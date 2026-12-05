// The full editor: schema (schema.ts) + React node views + input rules +
// slash menu + [[wikilink]] autocomplete + block-id decorations.
import { Extension, InputRule, PasteRule, type AnyExtension, type Editor, type NodeViewRenderer, type Range } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import Suggestion, { type SuggestionMatch, type Trigger } from "@tiptap/suggestion";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import { api, type NodeSummary } from "../lib/api";
import { cleanTitle } from "../lib/format";
import { baseExtensions, formatLink, parseLinkInner, type LinkParts } from "./schema";
import { HostExtension, hostOf, type EditorHost } from "./host";
import { menuRenderer, type MenuItem } from "./SuggestionMenu";
import { CalloutView, ColumnsView, EmbedView, MathBlockView, MathInlineView, RawBlockView } from "./views";
import { COLUMNS_FENCE, columnFence } from "./schema";
import { ListFold, foldables, toggleFold } from "./outline";
import { Fidelity } from "./fidelity";
import { TableKeys, TableToolbar, insertTable } from "./tables";
import { KeepTabInEditor, leaveCallout } from "./keys";
import "./editor.css";
import { Attachments } from "./attachments";
import { renderCodeBlock } from "./DiagramCodeBlock";
import { HeadingFold } from "./headingFold";
import { moreSlashItems, rankSlash } from "./slashExtra";
import { AudioNotes, insertStamp, recorder, startRecording, stopRecording } from "./audio";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

// ---------------------------------------------------------------------------
// Input and paste rules: typed or pasted syntax becomes nodes at once, so
// `[[Note]]` typed by hand is never saved as escaped text.

const LINK_TYPED = /(!?)\[\[([^[\]\n]+)\]\]$/;
const LINK_PASTED = /(!?)\[\[([^[\]\n]+)\]\]/g;

function linkRule(find: RegExp): { find: RegExp; handler: (p: { state: { tr: import("@tiptap/pm/state").Transaction; schema: import("@tiptap/pm/model").Schema }; range: Range; match: RegExpMatchArray }) => void } {
  return {
    find,
    handler: ({ state, range, match }) => {
      const type = state.schema.nodes[match[1] ? "embed" : "wikiLink"];
      state.tr.replaceWith(range.from, range.to, type.create(parseLinkInner(match[2])));
    },
  };
}

const MATH_TYPED = /(?:^|[^$\\\w])\$([^$\s](?:[^$\n]*[^$\s\\])?)\$$/;

// ---------------------------------------------------------------------------
// Wikilinks render as plain DOM (not React): a note can hold hundreds, and a
// React root per link made opening large notes slow.

const wikiLinkView: NodeViewRenderer = ({ node: initial, editor }) => {
  const dom = document.createElement("span");
  dom.className = "inline";
  const button = document.createElement("button");
  button.type = "button";
  button.contentEditable = "false";
  dom.appendChild(button);
  let node = initial;
  const draw = () => {
    const host = hostOf(editor);
    const a = node.attrs as LinkParts;
    const resolved = host.resolve(a.target);
    button.textContent = a.alias ?? (a.sub ? `${a.target} › ${a.sub.replace(/^\^/, "")}` : a.target);
    button.title = resolved ? `Open ${a.target}` : `${a.target} does not exist yet`;
    button.className = `wikilink ${resolved ? "" : "unresolved"}`;
  };
  draw();
  const reference = () => {
    const { target, sub } = node.attrs as LinkParts;
    return formatLink({ target: hostOf(editor).indexedTarget(target) ?? target, sub });
  };
  // Hover and click must use the same path selected by the source note's index.
  button.addEventListener("mouseenter", (e) => {
    hostOf(editor).onHover?.({ reference: reference(), rect: button.getBoundingClientRect(), immediate: e.metaKey || e.ctrlKey });
  });
  button.addEventListener("mouseleave", () => hostOf(editor).onHover?.(null));
  button.addEventListener("click", () => hostOf(editor).open(reference()));
  return {
    dom,
    update: (next) => {
      if (next.type !== node.type) return false;
      node = next;
      draw();
      return true;
    },
    selectNode: () => button.classList.add("is-selected"),
    deselectNode: () => button.classList.remove("is-selected"),
    ignoreMutation: () => true,
    stopEvent: (e) => e.type === "click" && e.target === button,
  };
};

// ---------------------------------------------------------------------------
// Block ids (`text ^block-id`) stay plain text; this only dims them.

const BLOCK_ID = /\s\^[A-Za-z0-9-]+\s*$/;

function blockIdDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock || node.type.name === "codeBlock") return;
    let last: { text: string; offset: number } | null = null;
    node.forEach((child, offset) => {
      last = child.isText ? { text: child.text ?? "", offset } : null;
    });
    const tail = last as { text: string; offset: number } | null;
    if (!tail) return;
    const m = BLOCK_ID.exec(tail.text);
    if (m) {
      const from = pos + 1 + tail.offset + m.index;
      decos.push(Decoration.inline(from, from + m[0].length, { class: "block-id" }));
    }
    return false;
  });
  return DecorationSet.create(doc, decos);
}

const BlockIds = Extension.create({
  name: "blockIds",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("blockIds"),
        state: {
          init: (_, state) => blockIdDecorations(state.doc),
          apply: (tr, old) => (tr.docChanged ? blockIdDecorations(tr.doc) : old),
        },
        props: {
          decorations(state) {
            return this.getState(state);
          },
        },
      }),
    ];
  },
});

// ---------------------------------------------------------------------------
// Slash menu

function columnsBlock(n: number) {
  const w = `${Math.round(100 / n)}%`;
  return {
    type: "columns",
    attrs: { fence: COLUMNS_FENCE },
    content: Array.from({ length: n }, () => ({ type: "column", attrs: { fence: columnFence(w), width: w }, content: [{ type: "paragraph" }] })),
  };
}

/** Fold or unfold the list item around the caret (slash menu; the key is ⌘.). */
function foldHere(e: Editor) {
  const { $from } = e.state.selection;
  const all = foldables(e.state.doc);
  for (let d = $from.depth; d > 0; d--) {
    const pos = $from.before(d);
    if (all.some((f) => f.pos === pos)) return toggleFold(e.state, e.view.dispatch, pos);
  }
  hostOf(e).onError("Fold works on a list item with indented items below it.");
  return false;
}

async function templateItems(host: EditorHost): Promise<MenuItem[]> {
  host.templates ??= await api.listTemplates().catch(() => []);
  return host.templates.map((t) => ({
    id: `template:${t.id}`,
    label: t.title,
    hint: "template",
    group: "Templates",
    run: (e, r) => {
      e.chain().focus().deleteRange(r).run();
      api
        .templateBody(t.id, host.title, host.client)
        .then((md) => e.chain().focus().insertContent(md, { contentType: "markdown" }).run())
        .catch((err) => host.onError(String(err)));
    },
  }));
}

function slashItems(): MenuItem[] {
  const block = (id: string, label: string, hint: string, run: MenuItem["run"], group = "Blocks"): MenuItem => ({ id, label, hint, run, group });
  return [
    block("text", "Text", "", (e, r) => e.chain().focus().deleteRange(r).setParagraph().run()),
    block("h1", "Heading 1", "#", (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 1 }).run()),
    block("h2", "Heading 2", "##", (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 2 }).run()),
    block("h3", "Heading 3", "###", (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 3 }).run()),
    block("bullet", "Bulleted list", "-", (e, r) => e.chain().focus().deleteRange(r).toggleBulletList().run()),
    block("ordered", "Numbered list", "1.", (e, r) => e.chain().focus().deleteRange(r).toggleOrderedList().run()),
    block("task", "Task list", "- [ ]", (e, r) => e.chain().focus().deleteRange(r).toggleTaskList().run()),
    block("quote", "Quote", ">", (e, r) => e.chain().focus().deleteRange(r).setBlockquote().run()),
    block("callout", "Callout", "> [!note]", (e, r) =>
      e.chain().focus().deleteRange(r).insertContent({ type: "callout", attrs: { kind: "note", title: "" }, content: [{ type: "paragraph" }] }).run(),
    ),
    block("toggle", "Toggle", "> [!note]+", (e, r) =>
      e.chain().focus().deleteRange(r).insertContent({ type: "callout", attrs: { kind: "note", title: "", fold: "+" }, content: [{ type: "paragraph" }] }).run(),
    ),
    block("code", "Code block", "```", (e, r) => e.chain().focus().deleteRange(r).setCodeBlock().run()),
    block("rule", "Divider", "---", (e, r) => e.chain().focus().deleteRange(r).setHorizontalRule().run()),
    block("table", "Table", "| a | b |", (e, r) => {
      e.chain().focus().deleteRange(r).run();
      insertTable(e);
    }),
    block("math", "Math block", "$$", (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: "mathBlock", attrs: { latex: "" } }).run(), "Math"),
    block("mathInline", "Inline math", "$x$", (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: "mathInline", attrs: { latex: "" } }).run(), "Math"),
    block("link", "Link to a note", "[[", (e, r) => e.chain().focus().deleteRange(r).insertContent("[[").run(), "Links"),
    block("embed", "Embed a note, block or PDF", "![[", (e, r) => e.chain().focus().deleteRange(r).insertContent("![[").run(), "Links"),
    block("database", "Database view", "![[Database#View]]", (e, r) => e.chain().focus().deleteRange(r).insertContent("![[").run(), "Links"),
    block("board", "Board (canvas)", "![[Board]]", (e, r) => e.chain().focus().deleteRange(r).insertContent("![[").run(), "Links"),
    block("calendar", "Calendar view of a database", "![[Database#Calendar]]", (e, r) => e.chain().focus().deleteRange(r).insertContent("![[").run(), "Links"),
    block("timeline", "Timeline view of a database", "![[Database#Timeline]]", (e, r) => e.chain().focus().deleteRange(r).insertContent("![[").run(), "Links"),
    block("columns", "2 columns", ":::: {.columns}", (e, r) => e.chain().focus().deleteRange(r).insertContent(columnsBlock(2)).run(), "Layout"),
    block("columns3", "3 columns", ":::: {.columns}", (e, r) => e.chain().focus().deleteRange(r).insertContent(columnsBlock(3)).run(), "Layout"),
    block("fold", "Fold or unfold list item", kbd("⌘."), (e, r) => {
      e.chain().focus().deleteRange(r).run();
      foldHere(e);
    }, "Layout"),
    block("record", recorder.get().status === "recording" ? "Stop recording" : "Record audio", "OneNote", (e, r) => {
      e.chain().focus().deleteRange(r).run();
      if (recorder.get().status === "recording") stopRecording();
      else void startRecording(e, hostOf(e).onError);
    }, "Audio"),
    block("timestamp", "Timestamp in the recording", kbd("⌘⏎"), (e, r) => {
      e.chain().focus().deleteRange(r).run();
      if (!insertStamp(e)) hostOf(e).onError("Timestamps are added while a recording runs.");
    }, "Audio"),
  ];
}

const SlashCommands = Extension.create({
  name: "slashCommands",
  addProseMirrorPlugins() {
    return [
      Suggestion<MenuItem>({
        editor: this.editor,
        pluginKey: new PluginKey("slash"),
        char: "/",
        startOfLine: false,
        allowedPrefixes: [" "],
        allow: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          return $from.parent.type.name !== "codeBlock";
        },
        items: async ({ query, editor }) => {
          const q = query.toLowerCase();
          // --- editor --- every block type, fuzzy ranked ("/tgl h2", "/warn", "/img")
          const blocks = rankSlash([...slashItems(), ...moreSlashItems()], query);
          // `/template` (or a template's name) lists the vault's templates.
          if (q.length < 2) return blocks;
          const templates = await templateItems(hostOf(editor));
          const rest = q.startsWith("template") ? q.slice(8).trim() : null;
          const hits = templates.filter((t) =>
            "template".startsWith(q) ? true : rest !== null ? t.label.toLowerCase().includes(rest) : q.length >= 3 && t.label.toLowerCase().includes(q),
          );
          return [...blocks, ...hits];
        },
        command: ({ editor, range, props }) => props.run(editor, range),
        render: menuRenderer("No block matches"),
      }),
    ];
  },
});

// ---------------------------------------------------------------------------
// [[ autocomplete: notes first, then `Note#` lists its headings and blocks.

function score(n: NodeSummary, q: string): number {
  const t = n.title.toLowerCase();
  if (!q) return n.kind === "markdown" ? 1 : 0.5;
  if (t === q) return 10;
  if (t.startsWith(q)) return 6;
  if (t.split(/[\s-]+/).some((w) => w.startsWith(q))) return 4;
  if (t.includes(q)) return 3;
  if (n.path.toLowerCase().includes(q)) return 1;
  return 0;
}

function insertLink(editor: Editor, range: Range, target: string, sub: string | null) {
  const before = editor.state.doc.textBetween(Math.max(0, range.from - 1), range.from);
  const embed = before === "!";
  const from = embed ? range.from - 1 : range.from;
  // Swallow a `]]` the user already typed after the caret.
  const after = editor.state.doc.textBetween(range.to, Math.min(editor.state.doc.content.size, range.to + 2));
  const to = after === "]]" ? range.to + 2 : range.to;
  editor
    .chain()
    .focus()
    .insertContentAt({ from, to }, [
      { type: embed ? "embed" : "wikiLink", attrs: { target, sub, alias: null } },
      { type: "text", text: " " },
    ])
    .run();
}

async function linkItems(host: EditorHost, query: string): Promise<MenuItem[]> {
  const q = query.replace(/\]+$/, "");
  const hash = q.indexOf("#");
  if (hash >= 0) {
    const targetText = q.slice(0, hash).trim();
    const subQ = q.slice(hash + 1).replace(/^\^/, "").toLowerCase();
    const node = host.resolve(targetText);
    if (!node) return [];
    try {
      const outline = await api.noteOutline(node.id);
      const target = targetText;
      const headings: MenuItem[] = outline.headings
        .filter((h) => !subQ || h.text.toLowerCase().includes(subQ))
        .map((h) => ({
          id: `h:${h.line}`,
          label: `${"  ".repeat(Math.max(0, h.level - 1))}${h.text}`,
          hint: `H${h.level}`,
          group: "Headings",
          run: (e, r) => insertLink(e, r, target, h.text),
        }));
      const blocks: MenuItem[] = outline.blocks
        .filter((b) => !subQ || b.id.includes(subQ) || b.text.toLowerCase().includes(subQ))
        .map((b) => ({
          id: `b:${b.id}`,
          label: b.text.length > 60 ? `${b.text.slice(0, 60)}…` : b.text,
          hint: `^${b.id}`,
          group: "Blocks",
          run: (e, r) => insertLink(e, r, target, `^${b.id}`),
        }));
      return [...headings, ...blocks].slice(0, 30);
    } catch {
      return [];
    }
  }
  const lq = q.trim().toLowerCase();
  const hits = host.nodes
    .map((n) => ({ n, s: score(n, lq) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.n.title.localeCompare(b.n.title))
    .slice(0, 8)
    .map(
      ({ n }): MenuItem => ({
        id: n.id,
        label: cleanTitle(n.title),
        hint: n.kind === "markdown" ? n.node_type : n.kind === "canvas" ? "canvas" : n.node_type,
        run: (e, r) => insertLink(e, r, n.kind === "asset" ? n.path : n.title, null),
      }),
    );
  if (lq && !hits.some((h) => h.label.toLowerCase() === lq)) {
    hits.push({
      id: "new",
      label: `Link to “${q.trim()}”`,
      hint: "new page",
      group: hits.length ? "Not in the vault" : undefined,
      run: (e, r) => insertLink(e, r, q.trim(), null),
    });
  }
  return hits;
}

/**
 * Match `[[query` from the last unclosed `[[` up to the caret only, so linking
 * in the middle of a paragraph never swallows the text after the caret.
 */
function findOpenLink({ $position }: Trigger): SuggestionMatch {
  if (!$position.parent.isTextblock) return null;
  const before = $position.parent.textBetween(0, $position.parentOffset, undefined, "\ufffc");
  const open = before.lastIndexOf("[[");
  if (open < 0) return null;
  const query = before.slice(open + 2);
  if (query.includes("]]") || query.includes("\ufffc") || query.length > 120) return null;
  const start = $position.start();
  return { range: { from: start + open, to: $position.pos }, query, text: `[[${query}` };
}

const WikiLinkSuggest = Extension.create({
  name: "wikiLinkSuggest",
  addProseMirrorPlugins() {
    const host = hostOf(this.editor);
    return [
      Suggestion<MenuItem>({
        editor: this.editor,
        pluginKey: new PluginKey("wikiLinkSuggest"),
        char: "[[",
        allowSpaces: true,
        allowedPrefixes: null,
        findSuggestionMatch: findOpenLink,
        allow: ({ state, range }) => state.doc.resolve(range.from).parent.type.name !== "codeBlock",
        items: ({ query }) => linkItems(host, query),
        command: ({ editor, range, props }) => props.run(editor, range),
        render: menuRenderer("Type a note title"),
      }),
    ];
  },
});

// ---------------------------------------------------------------------------

export function editorExtensions(host: EditorHost): AnyExtension[] {
  const views: Record<string, AnyExtension> = {};
  for (const ext of baseExtensions()) {
    switch (ext.name) {
      case "codeBlock":
        views[ext.name] = ext.extend({ addNodeView: () => renderCodeBlock });
        break;
      case "wikiLink":
        views[ext.name] = ext.extend({
          addNodeView: () => wikiLinkView,
          addInputRules: () => [new InputRule(linkRule(LINK_TYPED))],
          addPasteRules: () => [new PasteRule(linkRule(LINK_PASTED))],
        });
        break;
      case "embed":
        views[ext.name] = ext.extend({ addNodeView: () => ReactNodeViewRenderer(EmbedView, { as: "span" }) });
        break;
      case "mathInline":
        views[ext.name] = ext.extend({
          addNodeView: () => ReactNodeViewRenderer(MathInlineView, { as: "span" }),
          addInputRules: () => {
            return [
              new InputRule({
                find: MATH_TYPED,
                handler: ({ state, range, match }) => {
                  const start = range.from + match[0].indexOf("$");
                  state.tr.replaceWith(start, range.to, state.schema.nodes.mathInline.create({ latex: match[1] }));
                },
              }),
            ];
          },
        });
        break;
      case "mathBlock":
        views[ext.name] = ext.extend({
          addNodeView: () => ReactNodeViewRenderer(MathBlockView),
          addInputRules: () => {
            return [
              new InputRule({
                find: /^\$\$\s$/,
                handler: ({ state, range }) => {
                  const $from = state.doc.resolve(range.from);
                  // Only an otherwise empty paragraph turns into a math block.
                  if ($from.parent.type.name !== "paragraph" || $from.parent.textContent.trim() !== "$$") return null;
                  state.tr.replaceWith($from.before(), $from.after(), state.schema.nodes.mathBlock.create({ latex: "" }));
                },
              }),
            ];
          },
        });
        break;
      case "rawBlock":
        views[ext.name] = ext.extend({ addNodeView: () => ReactNodeViewRenderer(RawBlockView) });
        break;
      case "callout":
        views[ext.name] = ext.extend({
          addNodeView: () => ReactNodeViewRenderer(CalloutView),
          addKeyboardShortcuts(this: { editor: Editor }) {
            return { Enter: () => leaveCallout(this.editor) };
          },
        });
        break;
      case "columns":
        views[ext.name] = ext.extend({ addNodeView: () => ReactNodeViewRenderer(ColumnsView) });
        break;
      default:
        views[ext.name] = ext;
    }
  }
  return [
    HostExtension.configure({ host }),
    ...Object.values(views),
    Markdown.configure({ indentation: { style: "space", size: 2 } }),
    Fidelity,
    TableKeys,
    TableToolbar,
    KeepTabInEditor,
    BlockIds,
    ListFold.configure({ onChange: (keys) => host.onFolds(keys) }),
    HeadingFold.configure({ onChange: (keys) => host.onHeadingFolds?.(keys) }),
    AudioNotes,
    Attachments,
    SlashCommands,
    WikiLinkSuggest,
    Placeholder.configure({ placeholder: "Write, or type / for blocks and [[ to link" }),
  ];
}
