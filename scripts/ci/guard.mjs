// Repository guard: the project rules a machine can check, on the lines and
// files a change adds. Runs in CI (job "Preflight") and locally:
//
//   node scripts/ci/guard.mjs                  # your branch against main
//   node scripts/ci/guard.mjs --base <sha> --head <sha>
//
// Only *added* lines are judged, so old content never blocks a new change.
// A line that must break a rule on purpose (a test for the secret scanner, say)
// carries the marker `guard:allow` and a reason next to it; reviewers see it.
// Concept and rule list: docs/contribution-pipeline.md § Preflight.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { addedLines, args, diffSpec, git, range, report, root, summary } from "./lib.mjs";
import { SKIP_CONTENT, lineProblems } from "./rules.mjs";

const a = args();
const r = range(a);
const findings = [];
const add = (rule, msg, file, line, level = "error") => findings.push({ rule, msg, file, line, level });

// ---------------------------------------------------------------------------
// Rules on added lines (scripts/ci/rules.mjs)
// ---------------------------------------------------------------------------

const added = addedLines(r);
for (const [file, lines] of added) {
  if (SKIP_CONTENT.some((re) => re.test(file))) continue;
  for (const { line, text } of lines) for (const p of lineProblems(file, text)) add(p.rule, p.msg, file, line);
}

// ---------------------------------------------------------------------------
// Rules on changed files (mode, size, pairs)
// ---------------------------------------------------------------------------

const MAX_BYTES = 2 * 1024 * 1024;
const raw = git(["diff", "--raw", "--no-renames", "-z", ...diffSpec(r)]).split("\0").filter(Boolean);
const changed = [];
for (let i = 0; i + 1 < raw.length; i += 2) {
  const [, , newMode, , newSha, status] = raw[i].split(/\s+/);
  changed.push({ path: raw[i + 1], newMode, newSha, status });
}
for (const f of changed) {
  if (f.status === "D") continue;
  if (f.newMode === "120000") add("symlink", "Symbolic links are not accepted: they can point outside the repository.", f.path);
  if (f.newMode === "160000") add("submodule", "Git submodules are not accepted.", f.path);
  if (/^[0-9a-f]{40}$/.test(f.newSha) && !/^0+$/.test(f.newSha) && f.newMode !== "160000") {
    const size = Number(git(["cat-file", "-s", f.newSha]).trim());
    if (size > MAX_BYTES)
      add("large-file", `File is ${(size / 1048576).toFixed(1)} MiB (limit 2 MiB). Compress it, or keep it outside the repository.`, f.path);
  }
}
const paths = new Set(changed.map((f) => f.path));
if ([...paths].some((p) => p.startsWith("src-tauri/resources/demo-vault/")) && !paths.has("src/dev/fixtures.json"))
  add("fixtures", "The demo vault changed but src/dev/fixtures.json did not: run `node scripts/gen-fixtures.mjs` and commit the result.");

// ---------------------------------------------------------------------------
// Rules on the whole tree (cheap, deterministic)
// ---------------------------------------------------------------------------

const read = (p) => readFileSync(join(root, p), "utf8");
const versions = {
  "package.json": JSON.parse(read("package.json")).version,
  "src-tauri/Cargo.toml": /^version\s*=\s*"([^"]+)"/m.exec(read("src-tauri/Cargo.toml"))?.[1],
  "src-tauri/tauri.conf.json": JSON.parse(read("src-tauri/tauri.conf.json")).version,
};
if (new Set(Object.values(versions)).size !== 1)
  add("versions", `Versions differ: ${Object.entries(versions).map(([k, v]) => `${k}=${v}`).join(", ")}. Set the same version in all three.`);

const wfDir = join(root, ".github/workflows");
for (const name of existsSync(wfDir) ? readdirSync(wfDir) : []) {
  if (!/\.ya?ml$/.test(name)) continue;
  const file = `.github/workflows/${name}`;
  const lines = read(file).split("\n");
  lines.forEach((text, i) => {
    const m = /^\s*(?:-\s*)?uses:\s*([^\s#]+)/.exec(text);
    if (!m || m[1].startsWith("./")) return;
    if (m[1].startsWith("docker://")) {
      if (!/@sha256:[0-9a-f]{64}$/.test(m[1])) add("unpinned-action", "Pin docker:// actions by digest (@sha256:…).", file, i + 1);
    } else if (!/@[0-9a-f]{40}$/.test(m[1])) {
      add("unpinned-action", `\`${m[1]}\` is not pinned to a full commit SHA. Use owner/repo@<40-hex sha> # vX.Y.Z.`, file, i + 1);
    }
  });
  const src = lines.join("\n");
  if (/^\s*pull_request_target\s*:/m.test(src) && /github\.event\.pull_request\.head\.(sha|ref)|refs\/pull\//.test(src))
    add("pwn-request", "A pull_request_target workflow must never check out or run the pull request's code.", file);
}

// ---------------------------------------------------------------------------

const errors = findings.filter((f) => f.level === "error");
for (const f of findings) report(f.level, `[${f.rule}] ${f.msg}`, f.file, f.line);
const scope = `${r.base.slice(0, 9)}...${String(r.head).slice(0, 9)}, ${added.size} files with added lines, ${changed.length} files changed`;
if (errors.length === 0) console.log(`guard: ok (${scope})`);
else console.log(`\nguard: ${errors.length} problem(s) (${scope}). Each line above says how to fix it.`);
// A Markdown table cell: file names and messages come from the pull request, so
// backslashes, pipes and line breaks are escaped before the table is written.
const cell = (s) => String(s).replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
await summary(
  errors.length === 0
    ? `### Guard ✅\nNo rule broken (${scope}).`
    : `### Guard ❌\n| Rule | Where | Fix |\n|---|---|---|\n${errors
        .map((f) => `| ${f.rule} | ${f.file ? cell(`${f.file}${f.line ? `:${f.line}` : ""}`) : "—"} | ${cell(f.msg)} |`)
        .join("\n")}`,
);
process.exit(errors.length ? 1 : 0);
