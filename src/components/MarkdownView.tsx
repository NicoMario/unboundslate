// Read-only Markdown renderer for the Phase 1 reading view. It renders the
// subset used in vaults (headings, lists, checkboxes, quotes/callouts, code,
// math blocks) and turns [[wikilinks]] and ![[transclusions]] into live links.
// Phase 2 replaces it with the TipTap block editor.
import { Fragment, type ReactNode } from "react";
import type { Transclusion } from "../lib/api";

interface Props {
  body: string;
  transclusions: Transclusion[];
  onOpen: (reference: string) => void;
}

const INLINE = /(!?\[\[[^\]]+\]\])|(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(_[^_\s][^_]*_)|(\s\^[A-Za-z0-9-]+$)/g;

function parseLink(raw: string) {
  const embed = raw.startsWith("!");
  const inner = raw.replace(/^!?\[\[/, "").replace(/\]\]$/, "");
  const [targetPart, alias] = inner.split("|");
  const [target, sub] = targetPart.split("#");
  return { embed, target: target.trim(), sub: sub?.trim(), alias: alias?.trim() };
}

function inline(text: string, props: Props, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const key = `${keyBase}-${i++}`;
    if (m[1]) {
      const link = parseLink(tok);
      if (link.embed) {
        const t = props.transclusions.find(
          (x) => x.target === link.target && (x.block_id ?? x.heading ?? undefined) === link.sub?.replace(/^\^/, ""),
        );
        out.push(
          <span key={key} className="my-2 block rounded-lg border border-line bg-raised px-4 py-3 font-sans text-[14px]">
            <button
              className="mb-1 block font-mono text-[11px] text-cyan hover:underline"
              onClick={() => props.onOpen(link.target)}
            >
              ↪ {link.target}
              {link.sub ? `#${link.sub}` : ""}
            </button>
            <span className="whitespace-pre-wrap text-ink">
              {t?.content ?? (t ? "(missing block)" : /\.(pdf|png|jpe?g|gif|webp|svg)$/i.test(link.target) ? "Embedded asset" : "")}
            </span>
          </span>,
        );
      } else {
        out.push(
          <button
            key={key}
            className="text-cyan underline decoration-cyan/40 underline-offset-2 hover:decoration-cyan"
            onClick={() => props.onOpen(link.target)}
          >
            {link.alias ?? link.target}
          </button>,
        );
      }
    } else if (m[2]) out.push(<code key={key}>{tok.slice(1, -1)}</code>);
    else if (m[3]) out.push(<strong key={key}>{tok.slice(2, -2)}</strong>);
    else if (m[4] || m[5]) out.push(<em key={key}>{tok.slice(1, -1)}</em>);
    else if (m[6]) out.push(<span key={key} className="ml-1 font-mono text-[11px] text-faint">{tok.trim()}</span>);
    last = m.index! + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function MarkdownView(props: Props) {
  const lines = props.body.split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = `b${k++}`;
    if (/^```|^~~~/.test(line.trim())) {
      const fence = line.trim().slice(0, 3);
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) code.push(lines[i++]);
      i++;
      blocks.push(<pre key={key}>{code.join("\n")}</pre>);
      continue;
    }
    if (line.trim() === "$$") {
      const math: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim() !== "$$") math.push(lines[i++]);
      i++;
      blocks.push(
        <pre key={key} className="text-center !text-cyan">
          {math.join("\n")}
        </pre>,
      );
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const level = Math.min(h[1].length, 3);
      const Tag = (["h1", "h2", "h3"] as const)[level - 1];
      blocks.push(<Tag key={key}>{inline(h[2], props, key)}</Tag>);
      i++;
      continue;
    }
    if (line.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) quote.push(lines[i++].replace(/^>\s?/, ""));
      const callout = /^\[!(\w+)\]\s*(.*)$/.exec(quote[0] ?? "");
      blocks.push(
        <blockquote key={key}>
          {callout && (
            <div className="mb-1 font-sans text-[12px] font-semibold uppercase tracking-wide text-cyan">
              {callout[1]} {callout[2] && <span className="normal-case tracking-normal text-ink">· {callout[2]}</span>}
            </div>
          )}
          {(callout ? quote.slice(1) : quote).map((q, j) => (
            <Fragment key={j}>
              {inline(q, props, `${key}-${j}`)}
              <br />
            </Fragment>
          ))}
        </blockquote>,
      );
      continue;
    }
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      const items: ReactNode[] = [];
      const ordered = /^\s*\d+\./.test(line);
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
        const raw = lines[i].replace(/^\s*([-*+]|\d+\.)\s+/, "");
        const box = /^\[([ xX])\]\s+(.*)$/.exec(raw);
        items.push(
          <li key={i} className={box ? "list-none -ml-5" : undefined}>
            {box ? (
              <span className={box[1] !== " " ? "text-muted line-through" : undefined}>
                <span className="mr-2 font-mono text-[13px] text-cyan">{box[1] !== " " ? "☑" : "☐"}</span>
                {inline(box[2], props, `${key}-${i}`)}
              </span>
            ) : (
              inline(raw, props, `${key}-${i}`)
            )}
          </li>,
        );
        i++;
      }
      blocks.push(ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|>|```|~~~|\$\$|\s*([-*+]|\d+\.)\s)/.test(lines[i])) {
      para.push(lines[i++]);
    }
    if (para.length === 0) para.push(lines[i++]);
    blocks.push(<p key={key}>{inline(para.join(" "), props, key)}</p>);
  }
  return <article className="prose-slate selectable">{blocks}</article>;
}
