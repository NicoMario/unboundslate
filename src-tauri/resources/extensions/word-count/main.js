// Word count & reading time: an example extension (capability note.read only).
// It runs in a sandboxed frame; `slate` is the only API it has.
slate.commands.register("count", async () => {
  const note = await slate.note.read();
  const text = note.body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~=|]/g, " ");
  const words = (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu) || []).length;
  const chars = text.replace(/\s/g, "").length;
  const paragraphs = note.body.split(/\n\s*\n/).filter((p) => p.trim()).length;
  const minutes = Math.max(1, Math.round(words / 230));
  return {
    title: note.title,
    rows: [
      { label: "Words", value: words.toLocaleString("en-US") },
      { label: "Characters", value: chars.toLocaleString("en-US") },
      { label: "Paragraphs", value: String(paragraphs) },
      { label: "Reading time", value: `${minutes} min at 230 wpm` },
    ],
  };
});
