// Editor schema shared by the hybrid editor and its Markdown round-trip tests.
//
// The vault stays plain Markdown. Every node below maps to exactly one piece
// of vault syntax and renders it back byte-for-byte where possible:
//   [[target#sub|alias]]      → wikiLink   (inline atom)
//   ![[target#sub]]           → embed      (inline atom shown as a block: transclusion, PDF, image)
//   > [!kind] title           → callout    (block, content block+)
//   $x$  /  $$ … $$           → mathInline / mathBlock (KaTeX)
//   tables, HTML, definitions → rawBlock   (kept as source, never rewritten)
//   text ^block-id            → plain text (dimmed by a decoration, see blockIds.ts)
// React node views are attached in extensions.ts; this file has no DOM rendering
// beyond renderHTML so the round-trip tests run headless.
import { Extension, Node, mergeAttributes, type AnyExtension } from "@tiptap/core";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import { Fidelity } from "./fidelity";
import { splitRow, tableExtensions } from "./tables";
import StarterKit from "@tiptap/starter-kit";
import { Link } from "@tiptap/extension-link";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import { HIGHLIGHT_RE, Highlight } from "./highlight"; // --- editor ---
import { common, createLowlight } from "lowlight";

/** Syntax highlighting: lowlight's `common` set (37 languages), bundled locally. */
export const lowlight = createLowlight(common);

// ---------------------------------------------------------------------------
// Wikilinks and embeds

export interface LinkParts {
  target: string;
  /** `Heading` or `^block-id` after the `#`. */
  sub: string | null;
  alias: string | null;
}

export function parseLinkInner(inner: string): LinkParts {
  const pipe = inner.indexOf("|");
  const left = pipe >= 0 ? inner.slice(0, pipe) : inner;
  const alias = pipe >= 0 ? inner.slice(pipe + 1).trim() || null : null;
  const hash = left.indexOf("#");
  const target = (hash >= 0 ? left.slice(0, hash) : left).trim();
  const sub = hash >= 0 ? left.slice(hash + 1).trim() || null : null;
  return { target, sub, alias };
}

export function formatLink(p: { target: string; sub?: string | null; alias?: string | null }): string {
  return `${p.target}${p.sub ? `#${p.sub}` : ""}${p.alias ? `|${p.alias}` : ""}`;
}

const LINK_RE = /^\[\[([^[\]\n]+?)\]\]/;
const EMBED_RE = /^!\[\[([^[\]\n]+?)\]\]/;

export const WikiLink = Node.create({
  name: "wikiLink",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      target: { default: "" },
      sub: { default: null },
      alias: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: "a[data-wikilink]", getAttrs: (el) => parseLinkInner((el as HTMLElement).dataset.wikilink ?? "") }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["a", mergeAttributes(HTMLAttributes, { "data-wikilink": formatLink(node.attrs as LinkParts), class: "wikilink" }), node.attrs.alias ?? node.attrs.target];
  },

  renderText({ node }) {
    return `[[${formatLink(node.attrs as LinkParts)}]]`;
  },

  markdownTokenizer: {
    name: "wikiLink",
    level: "inline",
    start: (src: string) => {
      // Skip `![[` (embeds) so the embed tokenizer gets them.
      let i = src.indexOf("[[");
      while (i > 0 && src[i - 1] === "!") i = src.indexOf("[[", i + 2);
      return i;
    },
    tokenize: (src: string) => {
      const m = LINK_RE.exec(src);
      return m ? { type: "wikiLink", raw: m[0], inner: m[1] } : undefined;
    },
  },
  parseMarkdown: (token, h) => h.createNode("wikiLink", parseLinkInner(token.inner as string)),
  renderMarkdown: (node) => `[[${formatLink(node.attrs as LinkParts)}]]`,
});

export const Embed = Node.create({
  name: "embed",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      target: { default: "" },
      sub: { default: null },
      alias: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-embed]", getAttrs: (el) => parseLinkInner((el as HTMLElement).dataset.embed ?? "") }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-embed": formatLink(node.attrs as LinkParts), class: "embed" }), `![[${formatLink(node.attrs as LinkParts)}]]`];
  },

  renderText({ node }) {
    return `![[${formatLink(node.attrs as LinkParts)}]]`;
  },

  markdownTokenizer: {
    name: "embed",
    level: "inline",
    start: (src: string) => src.indexOf("![["),
    tokenize: (src: string) => {
      const m = EMBED_RE.exec(src);
      return m ? { type: "embed", raw: m[0], inner: m[1] } : undefined;
    },
  },
  parseMarkdown: (token, h) => h.createNode("embed", parseLinkInner(token.inner as string)),
  renderMarkdown: (node) => `![[${formatLink(node.attrs as LinkParts)}]]`,
});

// ---------------------------------------------------------------------------
// Callouts: `> [!note] Title` followed by quoted lines.

export const CALLOUT_KINDS = ["note", "info", "tip", "warning", "danger", "question", "quote", "todo", "example"] as const;

/** The first line of `src`, without scanning the rest. */
function firstLine(src: string): string {
  const nl = src.indexOf("\n");
  return nl < 0 ? src : src.slice(0, nl);
}

const CALLOUT_HEAD = /^>[ \t]?\[!([A-Za-z-]+)\]([+-]?)[ \t]*(.*)$/;

export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block*",
  defining: true,

  addAttributes() {
    return {
      kind: { default: "note" },
      /** The kind as written (`NOTE`, `Warning`), kept while the kind is unchanged. */
      spelling: { default: null },
      title: { default: "" },
      fold: { default: "" },
    };
  },

  parseHTML() {
    return [
      {
        tag: "div[data-callout]",
        getAttrs: (el) => ({ kind: (el as HTMLElement).dataset.callout, title: (el as HTMLElement).dataset.title ?? "" }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-callout": node.attrs.kind, "data-title": node.attrs.title, class: "callout" }), 0];
  },

  markdownTokenizer: {
    name: "callout",
    level: "block",
    start: (src: string) => {
      const m = /^>[ \t]?\[![A-Za-z-]+\]/m.exec(src);
      return m ? m.index : -1;
    },
    tokenize: (src: string, _tokens, lexer) => {
      const head = CALLOUT_HEAD.exec(firstLine(src));
      if (!head) return undefined;
      // Only the quoted lines plus one (splitting the whole rest of the note made lexing O(n²)).
      const lines: string[] = [];
      for (let at = 0; at <= src.length; ) {
        const nl = src.indexOf("\n", at);
        const line = src.slice(at, nl < 0 ? src.length : nl);
        lines.push(line);
        if (lines.length > 1 && !line.startsWith(">")) break;
        if (nl < 0) break;
        at = nl + 1;
      }
      let n = 1;
      while (n < lines.length && lines[n].startsWith(">")) n++;
      const inner = lines
        .slice(1, n)
        .map((l) => l.replace(/^>[ \t]?/, ""))
        .join("\n");
      const raw = lines.slice(0, n).join("\n") + (n < lines.length ? "\n" : "");
      return {
        type: "callout",
        raw,
        kind: head[1].toLowerCase(),
        spelling: head[1],
        fold: head[2],
        title: head[3].trim(),
        tokens: lexer.blockTokens(inner),
      };
    },
  },
  parseMarkdown: (token, h) =>
    h.createNode("callout", { kind: token.kind, spelling: token.spelling, title: token.title, fold: token.fold }, h.parseChildren(token.tokens ?? [])),
  renderMarkdown: (node, h) => {
    const kind = String(node.attrs?.kind ?? "note");
    const spelled = String(node.attrs?.spelling ?? "");
    const head = `> [!${spelled.toLowerCase() === kind ? spelled : kind}]${node.attrs?.fold ?? ""}${node.attrs?.title ? ` ${node.attrs.title}` : ""}`;
    const children = (node.content ?? []) as unknown[];
    const parts = children.map((child, i) => h.renderChild?.(child as never, i) ?? h.renderChildren([child as never]));
    const body = parts
      .join("\n\n")
      .split("\n")
      .map((l) => (l.trim() ? `> ${l}` : ">"))
      .join("\n");
    return body.trim() ? `${head}\n${body}` : head;
  },
});

// ---------------------------------------------------------------------------
// Columns side by side (Notion). Stored as Pandoc / Quarto fenced divs, so
// the file renders as columns in Quarto and reads as plain blocks anywhere
// else:
//   :::: {.columns}
//   ::: {.column width="50%"}
//   Left
//   :::
//   ::: {.column width="50%"}
//   Right
//   :::
//   ::::
// The fence lines are kept as written; a column's fence is regenerated only
// when its width changes.

const COLUMNS_OPEN = /^(:{3,})[ \t]*(?:\{[^}\n]*\.columns\b[^}\n]*\}|columns)[ \t]*$/;
const COLUMN_OPEN = /^(:{3,})[ \t]*(?:\{[^}\n]*\.column\b[^}\n]*\}|column)[ \t]*$/;
const FENCE_OPEN = /^:{3,}[ \t]*\S/;
const FENCE_CLOSE = /^:{3,}[ \t]*$/;

export const COLUMNS_FENCE = ":::: {.columns}";
export const columnFence = (width: string | null) => (width ? `::: {.column width="${width}"}` : "::: {.column}");

/** `width="40%"` in a column fence, or null. */
export function widthOf(fence: string): string | null {
  const m = /width\s*=\s*"?([\d.]+%?)"?/.exec(fence);
  return m ? m[1] : null;
}

function closingFence(fence: string): string {
  return /^:+/.exec(fence)?.[0] ?? ":::";
}

type ColumnToken = { fence: string; width: string | null; tokens: unknown[] };

export const Columns = Node.create({
  name: "columns",
  group: "block",
  content: "column+",
  defining: true,
  isolating: true,

  addAttributes() {
    return { fence: { default: COLUMNS_FENCE } };
  },

  parseHTML() {
    return [{ tag: "div[data-columns]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-columns": "", class: "columns" }), 0];
  },

  markdownTokenizer: {
    name: "columns",
    level: "block",
    start: (src: string) => {
      const m = /^:{3,}[ \t]*(?:\{[^}\n]*\.columns\b|columns)/m.exec(src);
      return m ? m.index : -1;
    },
    tokenize: (src: string, _tokens, lexer) => {
      if (!COLUMNS_OPEN.test(firstLine(src))) return undefined;
      const lines = src.split("\n");
      const columns: { fence: string; lines: string[] }[] = [];
      let depth = 1;
      let i = 1;
      for (; i < lines.length; i++) {
        const l = lines[i];
        if (depth === 1) {
          if (FENCE_CLOSE.test(l)) {
            depth = 0;
            break;
          }
          if (COLUMN_OPEN.test(l)) {
            columns.push({ fence: l, lines: [] });
            depth = 2;
            continue;
          }
          if (l.trim() === "") continue;
          return undefined; // Text outside a column: not this syntax.
        }
        if (FENCE_CLOSE.test(l) && depth === 2) {
          depth = 1;
          continue;
        }
        if (FENCE_OPEN.test(l)) depth++;
        else if (FENCE_CLOSE.test(l)) depth--;
        columns[columns.length - 1].lines.push(l);
      }
      if (depth !== 0 || !columns.length) return undefined;
      return {
        type: "columns",
        raw: lines.slice(0, i + 1).join("\n") + (i + 1 < lines.length ? "\n" : ""),
        fence: lines[0],
        columns: columns.map((c): ColumnToken => ({ fence: c.fence, width: widthOf(c.fence), tokens: lexer.blockTokens(c.lines.join("\n")) })),
      };
    },
  },
  parseMarkdown: (token, h) =>
    h.createNode(
      "columns",
      { fence: token.fence },
      (token.columns as ColumnToken[]).map((c) => {
        const children = h.parseChildren(c.tokens as never);
        return h.createNode("column", { fence: c.fence, width: c.width }, children.length ? children : [h.createNode("paragraph")]);
      }),
    ),
  renderMarkdown: (node, h) => {
    const fence = String(node.attrs?.fence || COLUMNS_FENCE);
    const cols = ((node.content ?? []) as unknown[]).map((c, i) => h.renderChild?.(c as never, i) ?? h.renderChildren([c as never]));
    return `${fence}\n${cols.join("\n")}\n${closingFence(fence)}`;
  },
});

export const Column = Node.create({
  name: "column",
  content: "block+",
  defining: true,
  isolating: true,

  addAttributes() {
    return { fence: { default: null }, width: { default: null } };
  },

  parseHTML() {
    return [{ tag: "div[data-column]", getAttrs: (el) => ({ width: (el as HTMLElement).dataset.width || null }) }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const w = node.attrs.width as string | null;
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-column": "", "data-width": w ?? "", class: "column", style: w ? `flex: 0 0 ${w}; max-width: ${w}` : "flex: 1 1 0" }),
      0,
    ];
  },

  renderMarkdown: (node, h) => {
    const width = (node.attrs?.width as string | null) ?? null;
    const stored = node.attrs?.fence as string | null;
    const fence = stored && widthOf(stored) === width ? stored : columnFence(width);
    const children = (node.content ?? []) as unknown[];
    const body = children.map((child, i) => h.renderChild?.(child as never, i) ?? h.renderChildren([child as never])).join("\n\n");
    return body.trim() ? `${fence}\n${body}\n${closingFence(fence)}` : `${fence}\n${closingFence(fence)}`;
  },
});

// ---------------------------------------------------------------------------
// Math (KaTeX). Inline `$x$` follows the Pandoc rule: no space after the
// opening or before the closing `$`, and the closing `$` is not followed by a
// digit, so "$5 and $10" stays text.

const MATH_INLINE = /^\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/;
const CURRENCY_BEFORE = /[\p{L}\p{N}-]/u;

export const MathInline = Node.create({
  name: "mathInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { latex: { default: "" } };
  },

  parseHTML() {
    return [{ tag: "span[data-math-inline]", getAttrs: (el) => ({ latex: (el as HTMLElement).dataset.mathInline }) }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-math-inline": node.attrs.latex }), `$${node.attrs.latex}$`];
  },

  renderText({ node }) {
    return `$${node.attrs.latex}$`;
  },

  markdownTokenizer: {
    name: "mathInline",
    level: "inline",
    start: (src: string) => {
      // A `$` right after a letter, digit or `-` is a currency sign (`US-$`, `5$`).
      for (let i = src.indexOf("$"); i >= 0; i = src.indexOf("$", i + 1)) {
        if (src[i + 1] === "$") {
          i++;
          continue;
        }
        if (i === 0 || !CURRENCY_BEFORE.test(src[i - 1])) return i;
      }
      return -1;
    },
    tokenize: (src: string, tokens: { raw?: string }[]) => {
      if (src.startsWith("$$")) return undefined;
      const prev = tokens?.[tokens.length - 1]?.raw ?? "";
      if (prev && CURRENCY_BEFORE.test(prev[prev.length - 1])) return undefined;
      const m = MATH_INLINE.exec(src);
      return m ? { type: "mathInline", raw: m[0], latex: m[1] } : undefined;
    },
  },
  parseMarkdown: (token, h) => h.createNode("mathInline", { latex: token.latex }),
  renderMarkdown: (node) => `$${node.attrs?.latex ?? ""}$`,
});

export const MathBlock = Node.create({
  name: "mathBlock",
  group: "block",
  atom: true,
  selectable: true,

  addAttributes() {
    return { latex: { default: "" } };
  },

  parseHTML() {
    return [{ tag: "div[data-math-block]", getAttrs: (el) => ({ latex: (el as HTMLElement).dataset.mathBlock }) }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-math-block": node.attrs.latex }), `$$${node.attrs.latex}$$`];
  },

  markdownTokenizer: {
    name: "mathBlock",
    level: "block",
    start: (src: string) => {
      const m = /^[ \t]*\$\$/m.exec(src);
      return m ? m.index : -1;
    },
    tokenize: (src: string) => {
      const m = /^[ \t]*\$\$([\s\S]*?)\$\$[ \t]*(?:\n|$)/.exec(src);
      if (!m) return undefined;
      return { type: "mathBlock", raw: m[0], latex: m[1].replace(/^\n/, "").replace(/\n$/, "") };
    },
  },
  parseMarkdown: (token, h) => h.createNode("mathBlock", { latex: token.latex }),
  renderMarkdown: (node) => `$$\n${node.attrs?.latex ?? ""}\n$$`,
});

// ---------------------------------------------------------------------------
// Raw blocks: Markdown the editor does not model (tables, HTML, link
// definitions). They are kept verbatim and edited as source.

export const RAW_TOKEN_TYPES = ["html", "def"] as const;

export const RawBlock = Node.create({
  name: "rawBlock",
  group: "block",
  atom: true,
  selectable: true,

  addAttributes() {
    return { source: { default: "" }, kind: { default: "markdown" } };
  },

  parseHTML() {
    return [{ tag: "pre[data-raw-block]", getAttrs: (el) => ({ source: (el as HTMLElement).textContent ?? "" }) }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["pre", mergeAttributes(HTMLAttributes, { "data-raw-block": node.attrs.kind }), node.attrs.source];
  },

  renderMarkdown: (node) => String(node.attrs?.source ?? "").replace(/\n+$/, ""),
});

// Raw inline source: HTML tags (`<span style=…>`, `<br>`, `<!-- -->`) and
// Templater tags (`<% tp.file.title %>`). Shown as a small source chip and
// written back verbatim; text between an opening and a closing tag stays
// editable text.
export const RawInline = Node.create({
  name: "rawInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { source: { default: "" }, kind: { default: "html" } };
  },

  parseHTML() {
    return [
      {
        tag: "code[data-raw-inline]",
        getAttrs: (el) => ({ source: (el as HTMLElement).textContent ?? "", kind: (el as HTMLElement).dataset.rawInline ?? "html" }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["code", mergeAttributes(HTMLAttributes, { "data-raw-inline": node.attrs.kind, class: "raw-inline", contenteditable: "false" }), node.attrs.source];
  },

  renderText({ node }) {
    return String(node.attrs.source ?? "");
  },

  markdownTokenizer: {
    name: "templaterInline",
    level: "inline",
    start: (src: string) => src.indexOf("<%"),
    tokenize: (src: string) => {
      const m = /^<%[^\n]*?%>/.exec(src);
      return m ? { type: "templaterInline", raw: m[0] } : undefined;
    },
  },
  renderMarkdown: (node) => String(node.attrs?.source ?? ""),
});

/** Maps the `templaterInline` token (tokenizer above) to a rawInline node. */
const TemplaterInlineParser = Extension.create({
  name: "templaterInlineParser",
  markdownTokenName: "templaterInline",
  parseMarkdown: (token, h) => h.createNode("rawInline", { source: token.raw, kind: "templater" }),
});

/**
 * Block-level source the editor does not model: Templater script blocks
 * (`<%* … %>` over several lines) and footnote definitions (`[^1]: …` with
 * indented continuation lines). Shown and edited as source, written verbatim.
 */
export const RawSource = Extension.create({
  name: "rawSource",
  markdownTokenName: "rawSource",
  markdownTokenizer: {
    name: "rawSource",
    level: "block",
    start: (src: string) => {
      const m = /^(?:<%|\[\^[^\]\s]+\]:)/m.exec(src);
      return m ? m.index : -1;
    },
    tokenize: (src: string) => {
      if (src.startsWith("<%")) {
        const close = src.indexOf("%>");
        if (close < 0) return undefined;
        const lineEnd = src.indexOf("\n", close);
        const end = lineEnd < 0 ? src.length : lineEnd;
        // A tag on one line followed by text is inline; a block runs to the end of its line.
        if (src.slice(close + 2, end).trim() !== "") return undefined;
        return { type: "rawSource", raw: src.slice(0, lineEnd < 0 ? end : end + 1), kind: "templater" };
      }
      const m = /^\[\^[^\]\s]+\]:[^\n]*(?:\n(?:(?: {2,}|\t)[^\n]*|[ \t]*(?=\n(?: {2,}|\t)\S)))*\n?/.exec(src);
      return m ? { type: "rawSource", raw: m[0], kind: "footnote" } : undefined;
    },
  },
  parseMarkdown: (token, h) => h.createNode("rawBlock", { source: String(token.raw ?? "").replace(/\n+$/, ""), kind: token.kind }),
});

/** Registers rawBlock as the parser for one marked token type. */
function rawParser(tokenType: string): AnyExtension {
  return Extension.create({
    name: `raw_${tokenType}`,
    markdownTokenName: tokenType,
    parseMarkdown: (token, h) => {
      // Inline HTML is handled by the paragraph; only block HTML lands here.
      if (tokenType === "html" && token.block === false) return [];
      return h.createNode("rawBlock", { source: String(token.raw ?? "").replace(/\n+$/, ""), kind: tokenType });
    },
  });
}

// ---------------------------------------------------------------------------
// Text encoding. The stock serializer backslash-escapes every `[ ] _ * ~ \`
// and HTML-encodes `& < >`, which rewrites vault files on every save
// (`[[`, `&`, `snake_case`). This encoder escapes only what would re-parse
// differently. Round-trip tests in markdown.test.ts cover it.

/** What CommonMark reads as raw HTML or an autolink after a `<` (so a literal `<` needs escaping). */
const HTML_START =
  /^<(?:[A-Za-z][A-Za-z0-9-]*(?:\s|\/?>|$)|\/[A-Za-z][A-Za-z0-9-]*\s*>|!--|\?|![A-Za-z]|!\[CDATA\[|[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*>|[^\s@<>]+@[^\s@<>]+>)/;

export function encodeText(text: string, atParagraphStart: boolean): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const prev = i > 0 ? text[i - 1] : "";
    const next = text[i + 1] ?? "";
    const rest = text.slice(i);
    switch (c) {
      case "\\":
        out += /[!-/:-@[-`{-~]/.test(next) ? "\\\\" : c;
        break;
      case "`":
        out += "\\`";
        break;
      case "*":
      case "_": {
        // A run of `*` or `_` between spaces (`___` blanks in templates, `3 * 4`)
        // can neither open nor close emphasis; intraword `_` (snake_case) is literal too.
        let a = i;
        while (a > 0 && text[a - 1] === c) a--;
        let b = i;
        while (b + 1 < text.length && text[b + 1] === c) b++;
        const before = a > 0 ? text[a - 1] : "";
        const after = text[b + 1] ?? "";
        const spaced = (before === "" || /\s/.test(before)) && (after === "" || /\s/.test(after)) && !(atParagraphStart && a === 0);
        const intraword = c === "_" && /[\p{L}\p{N}]/u.test(prev) && /[\p{L}\p{N}]/u.test(next);
        out += spaced || intraword ? c : `\\${c}`;
        break;
      }
      case "~":
        out += next === "~" || prev === "~" ? "\\~" : c;
        break;
      case "[":
        // `[^1]` is a footnote reference (Obsidian), never a link.
        out += !/^\[\^[^\]\s]+\]/.test(rest) && (next === "[" || /^\[[^\]\n]*\]\s*[([:]/.test(rest)) ? "\\[" : c;
        break;
      case "]":
        out += next === "]" ? "\\]" : c;
        break;
      case "$":
        // Escape only when this `$` could start inline math.
        out += MATH_INLINE.test(rest) || rest.startsWith("$$") ? "\\$" : c;
        break;
      case "&":
        out += /^&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.test(rest) ? "&amp;" : c;
        break;
      case "<":
        out += HTML_START.test(rest) ? "&lt;" : c;
        break;
      case "!":
        out += next === "[" ? "\\!" : c;
        break;
      case "=":
        // --- editor --- only where `==` would open a highlight
        out += next === "=" && prev !== "=" && HIGHLIGHT_RE.test(rest) ? "\\=" : c;
        break;
      default:
        out += c;
    }
  }
  if (atParagraphStart) {
    // Line-start syntax: headings, quotes, list markers, thematic breaks.
    out = out
      .replace(/^(#{1,6})(\s|$)/, "\\$1$2")
      .replace(/^>/, "\\>")
      // A lone marker ("- " with nothing after it) stays as typed.
      .replace(/^([-+*])(\s+\S)/, "\\$1$2")
      .replace(/^(\d+)([.)])(\s)/, "$1\\$2$3")
      .replace(/^(---|\*\*\*|___)\s*$/, "\\$1");
  }
  return out;
}

const CODE_TYPES = new Set(["code", "codeBlock"]);
type JSONish = { type?: string; text?: string; marks?: ({ type: string } | string)[]; content?: JSONish[]; attrs?: Record<string, unknown> };

// Patch the manager once: the method is private in the typings but stable.
const proto = MarkdownManager.prototype as unknown as {
  encodeTextForMarkdown: (text: string, node: JSONish, parent?: JSONish) => string;
};
proto.encodeTextForMarkdown = function (text: string, node: JSONish, parent?: JSONish) {
  const inCode =
    (parent?.type != null && CODE_TYPES.has(parent.type)) ||
    (node.marks ?? []).some((m) => CODE_TYPES.has(typeof m === "string" ? m : m.type));
  if (inCode) return text;
  const first = !!parent && parent.type === "paragraph" && parent.content?.[0] === node;
  return encodeText(text, first);
};

// Marks (bold, italic, links) also apply to inline atoms, so
// `**[[Note|alias]]**` keeps its bold. Stock TipTap marks text nodes only.
const INLINE_ATOMS = new Set(["wikiLink", "embed", "mathInline", "rawInline"]);
const markProto = MarkdownManager.prototype as unknown as {
  applyMarkToContent: (markType: string, content: JSONish[], attrs?: unknown) => JSONish[];
  parseHTMLToken: (token: { raw?: string; text?: string; block?: boolean }) => unknown;
  parseInlineTokens: (tokens: unknown[]) => JSONish[];
  tokenizeInline: (src: string) => unknown[];
  serialize: (doc: JSONish) => string;
};
const applyMark = markProto.applyMarkToContent;
markProto.applyMarkToContent = function (markType, content, attrs) {
  const out = applyMark.call(this, markType, content, attrs);
  return out.map((node, i) => {
    if (!node.type || !INLINE_ATOMS.has(node.type)) return node;
    const original = content[i];
    const mark = attrs ? { type: markType, attrs } : { type: markType };
    return { ...original, marks: [...(original.marks ?? []), mark] } as JSONish;
  });
};

// Inline HTML stays as written: tags become rawInline atoms, the text
// between them stays text. (Stock TipTap runs it through the DOM parser and
// keeps only the text, so `<span style>` and `<kbd>` disappeared.)
const parseHtml = markProto.parseHTMLToken;
markProto.parseHTMLToken = function (token) {
  if (token.block) return parseHtml.call(this, token);
  const raw = String(token.raw ?? token.text ?? "");
  const out: JSONish[] = [];
  let last = 0;
  for (const m of raw.matchAll(/<!--[\s\S]*?-->|<[^>]*>/g)) {
    const text = raw.slice(last, m.index);
    if (text) out.push(...this.parseInlineTokens(this.tokenizeInline(text)));
    out.push({ type: "rawInline", attrs: { source: m[0], kind: "html" } });
    last = (m.index ?? 0) + m[0].length;
  }
  const rest = raw.slice(last);
  if (rest) out.push(...this.parseInlineTokens(this.tokenizeInline(rest)));
  return out.length ? out : null;
};

// Serializing marks across inline atoms: TipTap closes every mark before a
// non-text node, which splits `**a [[b]] c**` into `**a** [[b]] **c**`. Marked
// atoms are serialized as placeholder text (so marks span them) and swapped
// back afterwards.
const serializeDoc = markProto.serialize;
markProto.serialize = function (doc) {
  const atoms: string[] = [];
  const swap = (node: JSONish): JSONish => {
    if (node.type && INLINE_ATOMS.has(node.type) && node.marks?.length) {
      const { marks, ...bare } = node;
      atoms.push(serializeDoc.call(this, { type: "doc", content: [{ type: "paragraph", content: [bare] }] }));
      return { type: "text", text: `${atoms.length - 1}`, marks };
    }
    return node.content ? { ...node, content: node.content.map(swap) } : node;
  };
  const out = serializeDoc.call(this, swap(doc));
  return atoms.length ? out.replace(/(\d+)/g, (_, i) => atoms[Number(i)]) : out;
};

// Speed: marked asks every block extension where its syntax could start
// next (to cut paragraphs), passing the whole rest of the document. Regexes
// over the rest made lexing O(n²): a 5,000-line note took seconds. A
// paragraph ends at the next blank line anyway, so the search stops there
// (and after 16 KB of text without one).
const tokenizerProto = MarkdownManager.prototype as unknown as {
  registerTokenizer: (t: {
    name?: string;
    level?: string;
    start?: string | ((src: string) => number);
    tokenize?: (src: string, ...rest: unknown[]) => unknown;
  }) => void;
};
/** The lines a list can span: up to the first unindented line that is not a list item. */
function listRegion(src: string): string {
  for (let at = src.indexOf("\n") + 1; at > 0 && at < src.length; ) {
    const nl = src.indexOf("\n", at);
    const line = src.slice(at, nl < 0 ? src.length : nl);
    if (line.trim() && !/^[ \t]/.test(line) && !/^(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.test(line)) return src.slice(0, at);
    if (nl < 0) break;
    at = nl + 1;
  }
  return src;
}

/** Where a GFM table could start in `src`: a line after a newline that QUICK_CHECK.table accepts. */
function tableStart(src: string): number {
  for (let nl = src.indexOf("\n"); nl >= 0 && nl < src.length - 1; nl = src.indexOf("\n", nl + 1)) {
    if (QUICK_CHECK.table(src.slice(nl + 1))) return nl + 1;
  }
  return -1;
}

/** Necessary first-line conditions of TipTap's table and task list tokenizers. */
const QUICK_CHECK: Record<string, (src: string) => boolean> = {
  table: (src) => {
    const a = src.indexOf("\n");
    if (a < 0 || !src.slice(0, a).includes("|")) return false;
    const b = src.indexOf("\n", a + 1);
    const sep = src.slice(a + 1, b < 0 ? src.length : b);
    // GFM: the delimiter row has as many cells as the header (TipTap mis-lexes the rest).
    return sep.includes("|") && /^[ \t|:]*-[ \t|:-]*$/.test(sep) && splitRow(sep).cells.length === splitRow(src.slice(0, a)).cells.length;
  },
  taskList: (src) => /^\s*[-+*]\s+\[([ xX])\]\s+/.test(src.slice(0, 400)),
};
const registerTokenizer = tokenizerProto.registerTokenizer;
/** `src` up to its first blank line (at most 16 KB); shared by all start calls at one position. */
let windowSrc = "";
let windowText = "";
function searchWindow(src: string): string {
  if (src === windowSrc) return windowText;
  const head = src.length > 16384 ? src.slice(0, 16384) : src;
  const blank = head.indexOf("\n\n");
  const end = blank < 0 ? head.length : blank + 2;
  windowSrc = src;
  windowText = end >= src.length ? src : src.slice(0, end);
  return windowText;
}

// Every MarkdownManager registers its tokenizers on the one global marked
// instance, so each editor opened (every note switch) added another copy
// and lexing got slower all session. A tokenizer name is registered once.
const registered = new WeakMap<object, Set<string>>();
tokenizerProto.registerTokenizer = function (tokenizer) {
  const instance = (this as unknown as { markedInstance: object }).markedInstance;
  const names = registered.get(instance) ?? new Set<string>();
  registered.set(instance, names);
  if (tokenizer.name) {
    if (names.has(tokenizer.name)) return;
    names.add(tokenizer.name);
  }
  // Same for tokenizers that split the whole rest before looking at its first lines.
  const quick = QUICK_CHECK[tokenizer.name ?? ""];
  if (quick && tokenizer.tokenize) {
    const tokenize = tokenizer.tokenize;
    const region = tokenizer.name === "taskList" ? listRegion : (src: string) => src;
    tokenizer = { ...tokenizer, tokenize: (src: string, ...rest: unknown[]) => (quick(src) ? tokenize(region(src), ...rest) : undefined) };
  }
  // TipTap's table `start` looks only at the first line of what it is given,
  // and marked gives it the rest of a paragraph from its second character,
  // so a paragraph line with a pipe was cut in the middle ("| ID" → "|").
  if (tokenizer.name === "table") tokenizer = { ...tokenizer, start: tableStart };
  const { start } = tokenizer;
  if (tokenizer.level !== "block" || !start) return registerTokenizer.call(this, tokenizer);
  const find = typeof start === "function" ? start : (src: string) => src.indexOf(start);
  const limited = (src: string) => find(searchWindow(src));
  return registerTokenizer.call(this, { ...tokenizer, start: limited });
};

// Empty list items ("- ", "1. ", "- [ ] ") reach the renderer with holes in
// their child list, which crashes TipTap's mark-span pass. Drop the holes.
const render = MarkdownManager.prototype as unknown as {
  renderNodesWithMarkBoundaries: (nodes: JSONish[], ...rest: unknown[]) => string;
};
const original = render.renderNodesWithMarkBoundaries;
render.renderNodesWithMarkBoundaries = function (nodes: JSONish[], ...rest: unknown[]) {
  return original.call(this, (nodes ?? []).filter(Boolean), ...rest);
};

// ---------------------------------------------------------------------------

// Markdown links: destinations with spaces or brackets are written as
// `<…>` (CommonMark), so `[x](<file with spaces.md>)` stays a link, and a link
// whose text is its URL is written as an autolink `<https://…>`.
const AUTOLINK = /^(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>\\`*_~[\]$&!]*|[^\s@<>\\`*_~[\]$&!]+@[^\s@<>\\`*_~[\]$&!]+)$/;

export const MarkdownLink = Link.extend({
  renderMarkdown: (node, h, ctx) => {
    const href = String(node.attrs?.href ?? "");
    const title = node.attrs?.title ? String(node.attrs.title) : "";
    const text = h.renderChildren(node);
    const spanned = (ctx?.meta as { markText?: string } | undefined)?.markText;
    if (!title && spanned && (spanned === href || `mailto:${spanned}` === href) && AUTOLINK.test(spanned)) return `<${text}>`;
    const dest = href === "" || /[\s()<>]/.test(href) ? `<${href.replace(/[<>\n]/g, (c) => encodeURIComponent(c))}>` : href;
    return `[${text}](${dest}${title ? ` "${title.replace(/["\\]/g, (c) => `\\${c}`)}"` : ""})`;
  },
});

/** Schema-level extensions (no node views). */
export function baseExtensions(): AnyExtension[] {
  return [
    StarterKit.configure({
      // Underline has no Markdown syntax; links in vaults are [[wikilinks]] or
      // plain Markdown links, handled by Link.
      underline: false,
      codeBlock: false,
      trailingNode: false,
      link: false,
    }),
    MarkdownLink.configure({
      // Keep links keyboard-reachable at render time. Adding tabindex later
      // makes ProseMirror replace the mark and retriggers the focus observer.
      HTMLAttributes: { tabindex: "0" },
      protocols: ["obsidian", "unboundslate"],
      openOnClick: false,
      autolink: true,
      linkOnPaste: true,
    }),
    CodeBlockLowlight.configure({ lowlight, defaultLanguage: null }),
    TaskList,
    TaskItem.configure({ nested: true }),
    WikiLink,
    Embed,
    Highlight, // --- editor ---
    Callout,
    Columns,
    Column,
    MathInline,
    MathBlock,
    ...tableExtensions(),
    RawBlock,
    RawInline,
    TemplaterInlineParser,
    RawSource,
    ...RAW_TOKEN_TYPES.map(rawParser),
  ];
}

/**
 * Frontmatter stays out of the editor: it is typed data, edited elsewhere. A
 * byte order mark travels with the frontmatter part, so the body never
 * starts with one.
 */
export function splitFrontmatter(raw: string): { frontmatter: string; body: string } {
  const m = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw);
  if (m) return { frontmatter: m[0], body: raw.slice(m[0].length) };
  return raw.startsWith("\uFEFF") ? { frontmatter: "\uFEFF", body: raw.slice(1) } : { frontmatter: "", body: raw };
}

/**
 * The inverse of splitFrontmatter. The body comes from the source-preserving
 * serializer (fidelity.ts) with its original trailing whitespace, so nothing
 * is normalized here.
 */
export function joinFrontmatter(frontmatter: string, body: string): string {
  return frontmatter + body;
}

/** Schema + Markdown + source fidelity, without views: what tests and scripts load. */
export function documentExtensions(): AnyExtension[] {
  return [...baseExtensions(), Markdown.configure({ indentation: { style: "space", size: 2 } }), Fidelity];
}
