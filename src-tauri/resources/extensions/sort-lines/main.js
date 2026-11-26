// Sort lines: an example extension (capabilities note.read, note.write).
// It never writes: it proposes the new text, which the app shows as a dry run.
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/;

function sortLists(body) {
  const lines = body.split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]);
    if (!m || m[1].length > 0) {
      out.push(lines[i++]);
      continue;
    }
    // A top-level list: each item with its indented children.
    const items = [];
    while (i < lines.length && (ITEM.test(lines[i]) || (/^\s+\S/.test(lines[i]) && items.length))) {
      const top = ITEM.exec(lines[i]);
      if (top && top[1].length === 0) items.push([lines[i]]);
      else items[items.length - 1].push(lines[i]);
      i++;
    }
    const key = (g) => g[0].replace(ITEM, "").toLocaleLowerCase();
    items.sort((a, b) => key(a).localeCompare(key(b)));
    for (const g of items) out.push(...g);
  }
  return out.join("\n");
}

slate.commands.register("sort", async () => {
  const note = await slate.note.read();
  const body = sortLists(note.body);
  if (body === note.body) return { title: note.title, rows: [{ label: "Lists", value: "already sorted" }] };
  await slate.note.proposeEdit({ body, summary: "Sorted list items A–Z" });
  return { title: note.title, rows: [{ label: "Proposed", value: "list items sorted A–Z" }] };
});
