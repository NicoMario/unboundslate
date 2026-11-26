// Keyboard handling that keeps the caret in the document.
//
// Tab and Shift-Tab indent and outdent list items (TipTap list items) and
// move between table cells (tables.ts). Everywhere else the browser would
// move focus to the next focusable element, which in a callout is the next
// callout's title field, so typing continued there. Here Tab never leaves
// the editor: in a code block it inserts a tab, elsewhere it does nothing.
import { Extension, type Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";

export const KeepTabInEditor = Extension.create({
  name: "keepTabInEditor",
  // Lower than lists and tables, so their Tab handlers run first.
  priority: 10,
  addKeyboardShortcuts() {
    return {
      Tab: ({ editor }) => {
        if (editor.state.selection.$from.parent.type.spec.code) return editor.commands.insertContent("\t");
        return true;
      },
      "Shift-Tab": () => true,
    };
  },
});

/**
 * Enter in an empty last paragraph of a callout leaves the callout (as in
 * Obsidian and Notion): the empty paragraph moves below it.
 */
export function leaveCallout(editor: Editor): boolean {
  const { state } = editor;
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type.name !== "paragraph" || $from.parent.content.size > 0) return false;
  const depth = $from.depth - 1;
  if (depth < 1) return false;
  const callout = $from.node(depth);
  if (callout.type.name !== "callout" || callout.childCount < 2 || $from.index(depth) !== callout.childCount - 1) return false;
  const paraStart = $from.before($from.depth);
  const after = $from.after(depth);
  const tr = state.tr.delete(paraStart, paraStart + $from.parent.nodeSize);
  const insertAt = tr.mapping.map(after);
  tr.insert(insertAt, state.schema.nodes.paragraph.create());
  tr.setSelection(TextSelection.create(tr.doc, insertAt + 1));
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}
