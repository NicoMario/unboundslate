/** Portable page links use the vault name and a vault-relative filename. */
export interface PageLink { vault: string; file: string; heading: string }

export function pageUrl(vault: string, file: string, heading = ""): string {
  const params = new URLSearchParams({ vault, file });
  if (heading) params.set("heading", heading);
  return `unboundslate://open?${params}`;
}

export function parsePageLink(raw: string): PageLink {
  const url = new URL(raw);
  if (!["unboundslate:", "obsidian:"].includes(url.protocol) || url.host !== "open" || url.username || url.password || (url.pathname && url.pathname !== "/"))
    throw Error("This link does not open a vault page.");
  for (const key of url.searchParams.keys()) {
    if (!["vault", "file", "heading"].includes(key) || url.searchParams.getAll(key).length !== 1)
      throw Error("Unsupported page link parameter.");
  }
  const vault = url.searchParams.get("vault") ?? "";
  const target = url.searchParams.get("file") ?? "";
  // For native links '#' can be part of a filename. Obsidian encodes its
  // section in the file parameter instead.
  const hash = url.protocol === "obsidian:" ? target.indexOf("#") : -1;
  const file = (hash < 0 ? target : target.slice(0, hash)).replaceAll("\\", "/");
  const heading = url.searchParams.get("heading") ?? (hash < 0 ? decodeURIComponent(url.hash.slice(1)) : target.slice(hash + 1));
  if (!vault || !file || file.split("/").some(part => !part || part.startsWith(".")) || /[:\u0000-\u001f]/u.test(file))
    throw Error("Choose a vault and a relative page path.");
  return { vault, file, heading };
}

export function resolveVault(link: PageLink, known: { path: string; name: string }[]) {
  const matches = known.filter(v => v.name === link.vault || v.path === link.vault);
  if (matches.length !== 1) throw Error(matches.length ? "Several vaults have this name. Use the full vault path in the link." : "Open this vault once from Settings so page links can find it.");
  return matches[0].path;
}

/** Match the path normalization used when the vault index records outgoing links. */
function targetKey(source: string, target: string): string {
  if (target.startsWith("./") || target.startsWith("../")) {
    const parts = source.split("/").slice(0, -1);
    for (const part of target.split("/")) {
      if (part === "..") {
        if (!parts.length) return "";
        parts.pop();
      } else if (part && part !== ".") parts.push(part);
    }
    target = parts.join("/");
  }
  return target.normalize().toLowerCase();
}

/** Resolve from the source note, including links with duplicate filenames elsewhere. */
export function documentLinks(context?: import("./api").NodeContext) {
  const source = context?.node.path ?? "";
  const links = new Map<string, string>();
  for (const link of context?.outgoing ?? []) {
    if (link.target_id) links.set(targetKey(source, link.target), link.target_id);
  }
  return (target: string) => links.get(targetKey(source, target));
}

export function followAttachmentLink(event: import("react").MouseEvent, doc: import("./api").NodeDocument, open: (id: string) => void) {
  const href = (event.target as Element | null)?.closest?.("a")?.getAttribute("href");
  if (!href || /^[a-z][a-z0-9+.-]*:|^[/#?]/i.test(href) || href.includes("#")) return;
  let path: string;
  try { path = decodeURIComponent(href); } catch { return; }
  const id = documentLinks(doc.context)(path);
  if (id) {
    event.preventDefault();
    event.stopPropagation();
    open(id);
  }
}
