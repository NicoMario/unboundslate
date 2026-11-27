// GFM tables as real tables (TipTap table extension, MIT): cell editing,
// Tab / Shift-Tab between cells, Enter to the cell below, a small toolbar for
// rows, columns and alignment.
//
// Byte fidelity: an untouched table is written verbatim (fidelity.ts). An
// edited table is patched row by row and cell by cell: rows and cells that
// did not change keep their original text, padding and pipes; only changed
// cells are written fresh, and the delimiter row only when the column count
// or an alignment changes.
import { Extension, type AnyExtension, type Editor } from "@tiptap/core";
import { Table, TableCell, TableHeader, TableRow, renderTableToMarkdown } from "@tiptap/extension-table";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

/** Schema part: table nodes with Markdown parse/render (no column resizing; widths are not Markdown). */
export function tableExtensions(): AnyExtension[] {
  return [
    Table.extend({
      // Stock output starts and ends with a newline; blocks are joined by the caller.
      renderMarkdown: (node, h) => renderTableToMarkdown(node, h).replace(/^\n+|\n+$/g, ""),
    }).configure({ resizable: false, renderWrapper: true }),
    TableRow,
    TableHeader,
    TableCell,
  ];
}

// ---------------------------------------------------------------------------
// Row and cell splitting

interface Row {
  prefix: string;
  cells: string[];
  suffix: string;
}

/** Splits a table line at unescaped pipes outside code spans (as TipTap's parser does). */
export function splitRow(line: string): Row {
  const parts: string[] = [];
  let cur = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && i + 1 < line.length) {
      cur += c + line[i + 1];
      i++;
    } else if (c === "`") {
      let run = 1;
      while (line[i + run] === "`") run++;
      const fence = "`".repeat(run);
      const close = line.indexOf(fence, i + run);
      if (close < 0) {
        cur += fence;
        i += run - 1;
      } else {
        cur += line.slice(i, close + run);
        i = close + run - 1;
      }
    } else if (c === "|") {
      parts.push(cur);
      cur = "";
    } else cur += c;
  }
  parts.push(cur);
  let prefix = "";
  let suffix = "";
  if (parts.length > 1 && parts[0].trim() === "") prefix = parts.shift() + "|";
  if (parts.length > 1 && parts[parts.length - 1].trim() === "") suffix = "|" + parts.pop();
  return { prefix, cells: parts, suffix };
}

function respace(orig: string | undefined, content: string): string {
  if (orig === undefined) return ` ${content} `;
  const lead = /^[ \t]*/.exec(orig)?.[0] ?? " ";
  const width = orig.length;
  const text = (lead || " ") + content;
  return text.length < width ? text.padEnd(width, " ") : `${text} `;
}

const joinRow = (r: Row) => r.prefix + r.cells.join("|") + r.suffix;

function alignOf(cell: PMNode): string | null {
  return (cell.attrs.align as string | null) ?? null;
}

function delimiterCell(align: string | null, like?: string): string {
  const dashes = like ? Math.max(3, like.replace(/[^-]/g, "").length) : 3;
  const bar = "-".repeat(dashes);
  const core = align === "left" ? `:${bar}` : align === "right" ? `${bar}:` : align === "center" ? `:${bar}:` : bar;
  const lead = like ? (/^\s*/.exec(like)?.[0] ?? " ") : " ";
  const trail = like ? (/\s*$/.exec(like)?.[0] ?? " ") : " ";
  return lead + core + trail;
}

/** A cell's inline content on one line (`<br>` for breaks, `\|` for pipes). */
export function cellMarkdown(render: (nodes: PMNode[]) => string, cell: PMNode): string {
  const children: PMNode[] = [];
  cell.forEach((c) => children.push(c));
  const text = render(children)
    .replace(/[ \t]*\\?\r?\n[ \t]*/g, "<br>")
    .replace(/\\.|\|/g, (m) => (m === "|" ? "\\|" : m));
  return text.trim();
}

/**
 * Patches an edited table into its original source. Returns null when the
 * source does not line up with the table (then the generic patch runs).
 */
export function patchTable(source: string, before: PMNode, after: PMNode, render: (nodes: PMNode[]) => string): string | null {
  const lines = source.split("\n");
  if (lines.length !== before.childCount + 1 || before.childCount === 0) return null;
  const rowLine = (r: number) => (r === 0 ? 0 : r + 1);
  const origRows: { node: PMNode; row: Row }[] = [];
  const cellText = new Map<PMNode, string>();
  const rowIndex = new Map<PMNode, number>();
  before.forEach((rowNode, _o, r) => {
    const row = splitRow(lines[rowLine(r)]);
    origRows.push({ node: rowNode, row });
    rowIndex.set(rowNode, r);
    if (row.cells.length === rowNode.childCount) rowNode.forEach((cell, _co, ci) => cellText.set(cell, row.cells[ci]));
  });
  const out: string[] = [];
  const style = origRows[0].row;
  after.forEach((rowNode, _o, r) => {
    const orig = rowIndex.get(rowNode);
    if (orig !== undefined) out.push(lines[rowLine(orig)]);
    else {
      const paired = origRows[r]?.row ?? style;
      const cells: string[] = [];
      // Changed cells keep the padding of the cell they replace, when the text fits.
      const old = origRows[r]?.node.childCount === rowNode.childCount ? origRows[r].row.cells : [];
      rowNode.forEach((cell, _co, ci) => cells.push(cellText.get(cell) ?? respace(old[ci], cellMarkdown(render, cell))));
      out.push(joinRow({ prefix: paired.prefix || style.prefix, cells, suffix: paired.suffix || style.suffix }));
    }
    if (r === 0) {
      // Delimiter row: kept unless the columns or their alignment changed.
      const delim = splitRow(lines[1]);
      const head = after.child(0);
      const oldHead = before.child(0);
      const same =
        head.childCount === oldHead.childCount && Array.from({ length: head.childCount }, (_, i) => alignOf(head.child(i)) === alignOf(oldHead.child(i))).every(Boolean);
      if (same && delim.cells.length === head.childCount) out.push(lines[1]);
      else {
        const cells: string[] = [];
        head.forEach((cell, _co, ci) => {
          // Reuse the delimiter cell of the same column (found by its header cell).
          let oldCol = -1;
          oldHead.forEach((c, _x, i) => {
            if (c === cell) oldCol = i;
          });
          if (oldCol < 0 && head.childCount === oldHead.childCount) oldCol = ci;
          const like = oldCol >= 0 ? delim.cells[oldCol] : undefined;
          const keep = like !== undefined && oldCol >= 0 && alignOf(oldHead.child(oldCol)) === alignOf(cell);
          cells.push(keep ? like : delimiterCell(alignOf(cell), like));
        });
        out.push(joinRow({ prefix: delim.prefix || style.prefix, cells, suffix: delim.suffix || style.suffix }));
      }
    }
  });
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// Keys and toolbar

const CELLS = new Set(["tableCell", "tableHeader"]);

function inTable(editor: Editor): boolean {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === "table") return true;
  return false;
}

/** Cell coordinates of the selection: row index, column index, row count. */
function cellPosition(editor: Editor): { row: number; col: number; rows: number } | null {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 1; d--) {
    const n = $from.node(d);
    if (CELLS.has(n.type.name)) {
      return { row: $from.index(d - 2), col: $from.index(d - 1), rows: $from.node(d - 2).childCount };
    }
  }
  return null;
}

function setColumnAlign(editor: Editor, align: "left" | "center" | "right" | null): boolean {
  const at = cellPosition(editor);
  if (!at) return false;
  const { $from } = editor.state.selection;
  let tablePos = -1;
  let table: PMNode | null = null;
  for (let d = $from.depth; d > 0; d--)
    if ($from.node(d).type.name === "table") {
      table = $from.node(d);
      tablePos = $from.before(d);
      break;
    }
  if (!table) return false;
  const tr = editor.state.tr;
  table.forEach((row, rowOffset) => {
    let cellOffset = 0;
    row.forEach((cell, _o, ci) => {
      if (ci === at.col && cell.attrs.align !== align) tr.setNodeMarkup(tablePos + 1 + rowOffset + 1 + cellOffset, undefined, { ...cell.attrs, align });
      cellOffset += cell.nodeSize;
    });
  });
  if (tr.docChanged) editor.view.dispatch(tr);
  return true;
}

export const TableKeys = Extension.create({
  name: "tableKeys",
  priority: 200,
  addKeyboardShortcuts() {
    return {
      // Enter moves to the cell below; at the last row it adds a row.
      Enter: () => {
        const e = this.editor;
        const at = cellPosition(e);
        if (!at) return false;
        if (at.row === at.rows - 1 && !e.commands.addRowAfter()) return false;
        const { $from } = e.state.selection;
        let d = $from.depth;
        while (d > 0 && !CELLS.has($from.node(d).type.name)) d--;
        const table = $from.node(d - 2);
        let pos = $from.start(d - 2);
        for (let r = 0; r <= at.row; r++) pos += table.child(r).nodeSize;
        const next = table.maybeChild(at.row + 1);
        if (!next) return true;
        pos += 1;
        const col = Math.min(at.col, next.childCount - 1);
        for (let c = 0; c < col; c++) pos += next.child(c).nodeSize;
        // End of the cell's first paragraph.
        e.commands.setTextSelection(pos + 2 + (next.child(col).firstChild?.content.size ?? 0));
        return true;
      },
      // Tab / Shift-Tab: next / previous cell with the caret at the end of its
      // text (stock TipTap selects the cell text, so typing replaced it).
      Tab: () => {
        const e = this.editor;
        if (!inTable(e)) return false;
        const moved = e.commands.goToNextCell() || (e.can().addRowAfter() && e.chain().addRowAfter().goToNextCell().run());
        if (moved) e.commands.setTextSelection(e.state.selection.to);
        return moved;
      },
      "Shift-Tab": () => {
        const e = this.editor;
        if (!inTable(e)) return false;
        const moved = e.commands.goToPreviousCell();
        if (moved) e.commands.setTextSelection(e.state.selection.to);
        return moved;
      },
      "Shift-Enter": () => (inTable(this.editor) ? this.editor.commands.setHardBreak() : false),
      "Mod-Alt-ArrowDown": () => inTable(this.editor) && this.editor.commands.addRowAfter(),
      "Mod-Alt-ArrowUp": () => inTable(this.editor) && this.editor.commands.addRowBefore(),
      "Mod-Alt-ArrowRight": () => inTable(this.editor) && this.editor.commands.addColumnAfter(),
      "Mod-Alt-ArrowLeft": () => inTable(this.editor) && this.editor.commands.addColumnBefore(),
    };
  },
});

type Action = { label: string; title: string; run: (e: Editor) => boolean };

const ACTIONS: Action[] = [
  { label: "+ Row", title: kbd("Add a row below (⌘⌥↓)"), run: (e) => e.chain().focus().addRowAfter().run() },
  { label: "+ Column", title: kbd("Add a column to the right (⌘⌥→)"), run: (e) => e.chain().focus().addColumnAfter().run() },
  { label: "− Row", title: "Delete this row", run: (e) => e.chain().focus().deleteRow().run() },
  { label: "− Column", title: "Delete this column", run: (e) => e.chain().focus().deleteColumn().run() },
  { label: "Left", title: "Align the column left", run: (e) => setColumnAlign(e, "left") },
  { label: "Center", title: "Center the column", run: (e) => setColumnAlign(e, "center") },
  { label: "Right", title: "Align the column right", run: (e) => setColumnAlign(e, "right") },
  { label: "Delete table", title: "Delete the whole table", run: (e) => e.chain().focus().deleteTable().run() },
];

class Toolbar {
  dom: HTMLDivElement;
  constructor(
    view: EditorView,
    private editor: Editor,
  ) {
    this.dom = document.createElement("div");
    this.dom.className = "table-toolbar";
    this.dom.setAttribute("role", "toolbar");
    this.dom.setAttribute("aria-label", "Table");
    this.dom.contentEditable = "false";
    for (const a of ACTIONS) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = a.label;
      b.title = a.title;
      // Keep the selection in the cell.
      b.addEventListener("mousedown", (ev) => ev.preventDefault());
      b.addEventListener("click", () => a.run(this.editor));
      this.dom.appendChild(b);
    }
    this.dom.hidden = true;
    view.dom.parentElement?.appendChild(this.dom);
    this.update(view);
  }

  update(view: EditorView) {
    const { $from } = view.state.selection;
    let tablePos = -1;
    for (let d = $from.depth; d > 0; d--)
      if ($from.node(d).type.name === "table") {
        tablePos = $from.before(d);
        break;
      }
    const host = view.dom.parentElement;
    if (tablePos < 0 || !host || !view.editable) {
      this.dom.hidden = true;
      return;
    }
    const el = view.nodeDOM(tablePos) as HTMLElement | null;
    if (!el?.getBoundingClientRect) {
      this.dom.hidden = true;
      return;
    }
    if (this.dom.parentElement !== host) host.appendChild(this.dom);
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    const box = el.getBoundingClientRect();
    const base = host.getBoundingClientRect();
    this.dom.hidden = false;
    this.dom.style.top = `${box.top - base.top + host.scrollTop - this.dom.offsetHeight - 4}px`;
    this.dom.style.left = `${box.left - base.left + host.scrollLeft}px`;
  }

  destroy() {
    this.dom.remove();
  }
}

/**
 * GFM stores alignment per column (the delimiter row). New rows and columns
 * get the alignment of their column's header cell, so the document matches
 * what the Markdown can say.
 */
function alignColumns(tr: Transaction, table: PMNode, tablePos: number): void {
  const head = table.firstChild;
  if (!head) return;
  table.forEach((row, rowOffset, r) => {
    if (r === 0) return;
    let cellOffset = 0;
    row.forEach((cell, _o, ci) => {
      const want = ci < head.childCount ? (head.child(ci).attrs.align ?? null) : null;
      if ((cell.attrs.align ?? null) !== want) tr.setNodeMarkup(tablePos + 1 + rowOffset + 1 + cellOffset, undefined, { ...cell.attrs, align: want });
      cellOffset += cell.nodeSize;
    });
  });
}

export const TableToolbar = Extension.create({
  name: "tableToolbar",
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey("tableToolbar"),
        view: (view) => new Toolbar(view, editor),
        appendTransaction: (trs, old, state) => {
          if (!trs.some((t) => t.docChanged)) return null;
          // Only top-level blocks that changed (cheap identity check).
          const before = new Set<PMNode>();
          old.doc.forEach((c) => before.add(c));
          const tr = state.tr;
          state.doc.forEach((child, offset) => {
            if (before.has(child)) return;
            child.descendants((n, p) => {
              if (n.type.name !== "table") return true;
              alignColumns(tr, n, offset + 1 + p);
              return false;
            });
            if (child.type.name === "table") alignColumns(tr, child, offset);
          });
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
});

/** Slash-menu table: a header row and two empty columns. */
export function insertTable(editor: Editor): boolean {
  return editor.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run();
}
