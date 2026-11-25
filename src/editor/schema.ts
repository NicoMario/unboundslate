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
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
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

const CALLOUT_HEAD = /^>[ \t]?\[!([A-Za-z-]+)\]([+-]?)[ \t]*(.*)$/;

export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block*",
  defining: true,

  addAttributes() {
    return {
      kind: { default: "note" },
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
      const lines = src.split("\n");
      const head = CALLOUT_HEAD.exec(lines[0]);
      if (!head) return undefined;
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
        fold: head[2],
        title: head[3].trim(),
        tokens: lexer.blockTokens(inner),
      };
    },
  },
  parseMarkdown: (token, h) =>
    h.createNode("callout", { kind: token.kind, title: token.title, fold: token.fold }, h.parseChildren(token.tokens ?? [])),
  renderMarkdown: (node, h) => {
    const head = `> [!${node.attrs?.kind ?? "note"}]${node.attrs?.fold ?? ""}${node.attrs?.title ? ` ${node.attrs.title}` : ""}`;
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
      const lines = src.split("\n");
      if (!COLUMNS_OPEN.test(lines[0])) return undefined;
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
      const i = src.indexOf("$");
      return i >= 0 && src[i + 1] !== "$" ? i : src.indexOf("$", i + 2) >= 0 && i >= 0 ? i : -1;
    },
    tokenize: (src: string) => {
      if (src.startsWith("$$")) return undefined;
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

export const RAW_TOKEN_TYPES = ["table", "html", "def"] as const;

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
        // A lone `*` between spaces never opens emphasis.
        out += (prev === "" || /\s/.test(prev)) && (next === "" || /\s/.test(next)) ? c : "\\*";
        break;
      case "_":
        // Intraword underscores (snake_case) are literal in CommonMark.
        out += /[\p{L}\p{N}]/u.test(prev) && /[\p{L}\p{N}]/u.test(next) ? c : /\s|^$/.test(next) && /\s|^$/.test(prev) ? c : "\\_";
        break;
      case "~":
        out += next === "~" || prev === "~" ? "\\~" : c;
        break;
      case "[":
        out += next === "[" || /^\[[^\]\n]*\]\s*[([:]/.test(rest) ? "\\[" : c;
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
        out += /^<[A-Za-z/!?]/.test(rest) ? "&lt;" : c;
        break;
      case "!":
        out += next === "[" ? "\\!" : c;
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
type JSONish = { type?: string; text?: string; marks?: ({ type: string } | string)[]; content?: JSONish[] };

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

/** Schema-level extensions (no node views). */
export function baseExtensions(): AnyExtension[] {
  return [
    StarterKit.configure({
      // Underline has no Markdown syntax; links in vaults are [[wikilinks]] or
      // plain Markdown links, handled by Link.
      underline: false,
      codeBlock: false,
      trailingNode: false,
      link: { openOnClick: false, autolink: true, linkOnPaste: true },
    }),
    CodeBlockLowlight.configure({ lowlight, defaultLanguage: null }),
    TaskList,
    TaskItem.configure({ nested: true }),
    WikiLink,
    Embed,
    Callout,
    Columns,
    Column,
    MathInline,
    MathBlock,
    RawBlock,
    ...RAW_TOKEN_TYPES.map(rawParser),
  ];
}

/** Frontmatter stays out of the editor: it is typed data, edited elsewhere. */
export function splitFrontmatter(raw: string): { frontmatter: string; body: string } {
  const m = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw);
  return m ? { frontmatter: m[0], body: raw.slice(m[0].length) } : { frontmatter: "", body: raw };
}

export function joinFrontmatter(frontmatter: string, body: string): string {
  const b = body.replace(/\s+$/, "") + "\n";
  return frontmatter ? `${frontmatter}${b}` : b;
}
