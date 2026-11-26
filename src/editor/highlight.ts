// `==highlight==` (Obsidian), with Obsidian 1.14's six colours written as a
// leading colour emoji: `==🔴text==`, `==🟢text==`. The emoji is kept in
// the `color` attribute and written back in front of the text, so the file
// is unchanged; the editor shows only the coloured text.
import { Mark, markInputRule, mergeAttributes } from "@tiptap/core";

/** Colour name → the emoji Obsidian writes for it. */
export const HIGHLIGHT_COLORS: Record<string, string> = {
  red: "🔴",
  orange: "🟠",
  yellow: "🟡",
  green: "🟢",
  blue: "🔵",
  purple: "🟣",
};
const BY_EMOJI = new Map(Object.entries(HIGHLIGHT_COLORS).map(([k, v]) => [v, k]));
const LEAD = /^(🔴|🟠|🟡|🟢|🔵|🟣)/u;

/** `==x==`: no space after the opening or before the closing marks, not part of a longer `=` run. */
export const HIGHLIGHT_RE = /^==(?![\s=])((?:\\.|[^\n\\])*?[^\s\\=])==(?!=)/;

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    highlight: {
      toggleHighlight: (attrs?: { color?: string | null }) => ReturnType;
    };
  }
}

export const Highlight = Mark.create({
  name: "highlight",

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => (el as HTMLElement).dataset.color ?? null,
        renderHTML: (a) => (a.color ? { "data-color": a.color } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "mark" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["mark", mergeAttributes(HTMLAttributes, { class: "hl" }), 0];
  },

  markdownTokenizer: {
    name: "highlight",
    level: "inline",
    start: (src: string) => src.indexOf("=="),
    tokenize: (src: string, _tokens, lexer) => {
      const m = HIGHLIGHT_RE.exec(src);
      if (!m) return undefined;
      const lead = LEAD.exec(m[1]);
      const inner = lead ? m[1].slice(lead[0].length) : m[1];
      if (!inner) return undefined;
      return { type: "highlight", raw: m[0], color: lead ? BY_EMOJI.get(lead[0]) : null, tokens: lexer.inlineTokens(inner) };
    },
  },
  parseMarkdown: (token, h) => h.applyMark("highlight", h.parseInline(token.tokens ?? []), token.color ? { color: token.color } : undefined),
  renderMarkdown: (node, h) => {
    const color = (node as { attrs?: { color?: string | null } }).attrs?.color;
    return `==${color ? (HIGHLIGHT_COLORS[color] ?? "") : ""}${h.renderChildren(node)}==`;
  },

  addCommands() {
    return {
      toggleHighlight:
        (attrs) =>
        ({ commands }) =>
          commands.toggleMark(this.name, attrs ?? {}),
    };
  },

  addKeyboardShortcuts() {
    return { "Mod-Shift-h": () => this.editor.commands.toggleHighlight() };
  },

  addInputRules() {
    return [markInputRule({ find: /(?:^|\s)(==(?![\s=])([^=\n]*[^\s=])==)$/, type: this.type })];
  },
});
