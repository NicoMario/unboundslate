// Obsidian's callout types with their aliases (https://help.obsidian.md/callouts).
// A callout keeps the kind as written (`[!faq]`, `[!WARNING]`); the family
// only decides the colour of its hairline.

export const CALLOUT_TYPES: { kind: string; label: string; aliases: string[]; tone: "signal" | "verified" | "amber" | "quiet" }[] = [
  { kind: "note", label: "Note", aliases: [], tone: "signal" },
  { kind: "abstract", label: "Abstract", aliases: ["summary", "tldr"], tone: "signal" },
  { kind: "info", label: "Info", aliases: [], tone: "signal" },
  { kind: "todo", label: "Todo", aliases: [], tone: "signal" },
  { kind: "tip", label: "Tip", aliases: ["hint", "important"], tone: "verified" },
  { kind: "success", label: "Success", aliases: ["check", "done"], tone: "verified" },
  { kind: "question", label: "Question", aliases: ["help", "faq"], tone: "amber" },
  { kind: "warning", label: "Warning", aliases: ["caution", "attention"], tone: "amber" },
  { kind: "failure", label: "Failure", aliases: ["fail", "missing"], tone: "amber" },
  { kind: "danger", label: "Danger", aliases: ["error"], tone: "amber" },
  { kind: "bug", label: "Bug", aliases: [], tone: "amber" },
  { kind: "example", label: "Example", aliases: [], tone: "signal" },
  { kind: "quote", label: "Quote", aliases: ["cite"], tone: "quiet" },
];

/** The type a kind (or alias) belongs to; unknown kinds behave like `note`, as in Obsidian. */
export function calloutType(kind: string) {
  const k = kind.toLowerCase();
  return CALLOUT_TYPES.find((t) => t.kind === k || t.aliases.includes(k)) ?? CALLOUT_TYPES[0];
}
