// Checks relative links in every tracked Markdown file: the target file must
// exist and, for `file.md#anchor` or `#anchor`, the heading must exist
// (GitHub's slug rules). External links (http, mailto) are not fetched.
//
//   node scripts/check-links.mjs [--allow docs/some-pending.md ...]
//
// Exit code 1 when a link is broken.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const allow = new Set();
for (let i = 2; i < process.argv.length; i++) if (process.argv[i] === "--allow") allow.add(normalize(process.argv[++i]));

const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "*.md"], { cwd: root, encoding: "utf8" })
  .split("\n")
  .filter((f) => f && !f.startsWith("node_modules/") && existsSync(join(root, f)));

const slugCache = new Map();
function slugs(file) {
  if (slugCache.has(file)) return slugCache.get(file);
  const seen = new Map();
  const out = new Set();
  let fence = false;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const m = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    const base = m[1]
      .replace(/<[^>]+>/g, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/\s/g, "-");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.add(n ? `${base}-${n}` : base);
  }
  slugCache.set(file, out);
  return out;
}

let broken = 0;
let checked = 0;
for (const f of files) {
  const abs = join(root, f);
  let fence = false;
  readFileSync(abs, "utf8")
    .split("\n")
    .forEach((line, i) => {
      if (/^\s*(```|~~~)/.test(line)) fence = !fence;
      if (fence) return;
      const text = line.replace(/`[^`]*`/g, "");
      for (const m of text.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)|^\s*\[[^\]]+\]:\s*(\S+)/g)) {
        const target = m[1] ?? m[2];
        if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
        checked++;
        const [path, anchor] = target.split("#");
        const dest = path ? normalize(join(dirname(abs), decodeURIComponent(path))) : abs;
        const rel = relative(root, dest);
        let problem = null;
        if (path && !existsSync(dest)) problem = allow.has(rel) ? null : "missing file";
        else if (anchor && existsSync(dest) && statSync(dest).isFile() && dest.endsWith(".md") && !slugs(dest).has(decodeURIComponent(anchor).toLowerCase())) problem = "missing anchor";
        if (problem) {
          broken++;
          console.log(`${f}:${i + 1}: ${problem}: ${target}`);
        }
      }
    });
}
console.log(`${files.length} Markdown files, ${checked} relative links, ${broken} broken${allow.size ? ` (allowed pending: ${[...allow].join(", ")})` : ""}`);
process.exit(broken ? 1 : 0);
