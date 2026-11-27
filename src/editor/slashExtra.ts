// More slash-menu blocks (toggle headings, every callout type, highlight,
// files, diagrams) and fuzzy ranking: "/tgl h2", "/warn", "/img" find their
// block. Keywords count like a path: matched, but below the label.
import type { Editor } from "@tiptap/core";
import { rank } from "../lib/fuzzy";
import { inTauri } from "../lib/api";
import type { MenuItem } from "./SuggestionMenu";
import { CALLOUT_TYPES } from "./callouts";
import { attachFiles, pasteTarget } from "./attachments";
import { HIGHLIGHT_COLORS } from "./highlight";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

/** Search words for the built-in items (by id). */
export const SLASH_KEYWORDS: Record<string, string> = {
  text: "paragraph plain",
  h1: "heading title",
  h2: "heading subtitle",
  h3: "heading",
  bullet: "unordered list ul",
  ordered: "ol numbers",
  task: "todo checkbox check",
  quote: "blockquote citation",
  callout: "admonition box note",
  toggle: "fold collapse details",
  code: "snippet pre fence",
  rule: "divider separator hr line",
  table: "grid rows columns",
  math: "latex katex equation formula",
  mathInline: "latex katex equation",
  link: "wikilink reference",
  embed: "transclusion include",
  columns: "layout side by side",
  columns3: "layout three",
  record: "audio voice microphone",
};

function fileItem(): MenuItem {
  return {
    id: "file",
    label: "Image or file",
    hint: "![[…]]",
    group: "Media",
    run: (e, r) => {
      e.chain().focus().deleteRange(r).run();
      void pickFiles(e);
    },
  };
}

/** Choose files (desktop: the system dialog; preview: a file input) and embed them at the caret. */
async function pickFiles(e: Editor) {
  const at = pasteTarget(e.state);
  if (inTauri) {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const picked = await open({ multiple: true, title: "Add files to the note" });
      const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
      if (paths.length) await attachFiles(e, at, paths);
      return;
    } catch {
      /* the browser preview has no dialog: fall through */
    }
  }
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.onchange = () => void attachFiles(e, at, [...(input.files ?? [])]);
  input.click();
}

export function moreSlashItems(): MenuItem[] {
  const items: MenuItem[] = [];
  for (const level of [4, 5, 6] as const)
    items.push({ id: `h${level}`, label: `Heading ${level}`, hint: "#".repeat(level), group: "Blocks", run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level }).run() });
  for (const level of [1, 2, 3] as const)
    items.push({
      id: `toggleH${level}`,
      label: `Toggle heading ${level}`,
      hint: `${"#".repeat(level)} ▸`,
      group: "Blocks",
      // Every top-level heading folds (chevron or ⌘.), as in Obsidian; the fold is view state.
      run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level }).run(),
    });
  items.push({
    id: "highlight",
    label: "Highlight",
    hint: kbd("==text== ⌘⇧H"),
    group: "Text",
    run: (e, r) => e.chain().focus().deleteRange(r).toggleHighlight().run(),
  });
  for (const [color, emoji] of Object.entries(HIGHLIGHT_COLORS))
    items.push({
      id: `highlight-${color}`,
      label: `Highlight ${color}`,
      hint: `==${emoji}…==`,
      group: "Text",
      run: (e, r) => e.chain().focus().deleteRange(r).toggleHighlight({ color }).run(),
    });
  for (const t of CALLOUT_TYPES.slice(1))
    items.push({
      id: `callout-${t.kind}`,
      label: `Callout: ${t.label}`,
      hint: `> [!${t.kind}]`,
      group: "Callouts",
      run: (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: "callout", attrs: { kind: t.kind, title: "" }, content: [{ type: "paragraph" }] }).run(),
    });
  items.push(fileItem());
  items.push({
    id: "mermaid",
    label: "Mermaid diagram",
    hint: "```mermaid",
    group: "Media",
    run: (e, r) => e.chain().focus().deleteRange(r).setCodeBlock({ language: "mermaid" }).insertContent("flowchart LR\n  A --> B").run(),
  });
  return items;
}

/** Fuzzy order for a query; groups only without one (they would repeat in a ranked list). */
export function rankSlash(items: MenuItem[], query: string): MenuItem[] {
  const q = query.trim();
  if (!q) {
    const order = ["Blocks", "Text", "Callouts", "Layout", "Media", "Links", "Math", "Audio", "Templates"];
    const at = (i: MenuItem) => (order.indexOf(i.group ?? "Blocks") + 1 || order.length + 1);
    return items.map((item, i) => ({ item, i })).sort((a, b) => at(a.item) - at(b.item) || a.i - b.i).map((x) => x.item);
  }
  const cands = items.map((i) => ({ id: i.id, title: i.label, path: `${i.id} ${SLASH_KEYWORDS[i.id] ?? ""} ${i.hint ?? ""} ${i.group ?? ""}`, item: i }));
  return rank(q, cands, [], 40).map((m) => ({ ...m.item.item, group: undefined }));
}

