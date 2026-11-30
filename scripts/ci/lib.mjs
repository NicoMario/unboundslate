// Shared helpers for the CI scripts in scripts/ci/. Zero dependencies: Node 20+
// and git only, so every check runs the same way on a laptop and in CI.
// Concept: docs/contribution-pipeline.md
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();

export function git(args, opts = {}) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, ...opts });
}

export function tryGit(args) {
  try {
    return git(args, { stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

/** Parses `--name value` and `--flag` arguments. */
export function args(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) out._.push(a);
    else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) out[a.slice(2)] = argv[++i];
    else out[a.slice(2)] = true;
  }
  return out;
}

/** The GitHub event payload when running in Actions, else null. */
export function event() {
  const p = process.env.GITHUB_EVENT_PATH;
  if (!p) return null;
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

/**
 * The commit range to check. Explicit `--base`/`--head` win; in Actions the
 * range comes from the event (pull request, merge queue, push); locally it is
 * the merge base with origin/main (or main) up to HEAD.
 */
export function range(a = args()) {
  if (a.base) return { base: a.base, head: a.head || "HEAD" };
  const ev = event();
  if (ev?.pull_request) return { base: ev.pull_request.base.sha, head: ev.pull_request.head.sha };
  if (ev?.merge_group) return { base: ev.merge_group.base_sha, head: ev.merge_group.head_sha };
  if (ev?.before && !/^0+$/.test(ev.before) && ev.after) return { base: ev.before, head: ev.after };
  for (const ref of ["origin/main", "main"]) {
    const mb = tryGit(["merge-base", ref, "HEAD"]);
    if (mb) return { base: mb, head: "HEAD" };
  }
  return { base: tryGit(["rev-list", "--max-parents=0", "HEAD"]).split("\n")[0], head: "HEAD" };
}

/**
 * The diff arguments for a range: `base...head` (changes on head since the
 * merge base) when both commits are known, else a plain two-point diff (for
 * example against the empty tree, or a base a force push removed).
 */
export function diffSpec({ base, head }) {
  if (tryGit(["merge-base", base, head])) return [`${base}...${head}`];
  if (tryGit(["cat-file", "-t", base])) return [base, head];
  console.log(`! base ${base} is not in this clone; checking only the last commit (fetch more history to check the whole range)`);
  return [`${head}~1`, head];
}

/** Files changed between base and head: [{ status, path }]. */
export function changedFiles({ base, head }) {
  const out = git(["diff", "--name-status", "--no-renames", "-z", ...diffSpec({ base, head })]);
  const parts = out.split("\0").filter(Boolean);
  const files = [];
  for (let i = 0; i + 1 < parts.length; i += 2) files.push({ status: parts[i], path: parts[i + 1] });
  return files;
}

/** Added lines per file between base and head: Map<path, [{ line, text }]>. Binary files are skipped. */
export function addedLines({ base, head }) {
  const diff = git(["diff", "--unified=0", "--no-renames", "--no-color", "--text", ...diffSpec({ base, head })]);
  const out = new Map();
  let file = null;
  let lineNo = 0;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("+++ ")) {
      file = raw === "+++ /dev/null" ? null : raw.slice(6);
      if (file && !out.has(file)) out.set(file, []);
      continue;
    }
    if (raw.startsWith("@@")) {
      const m = /\+(\d+)/.exec(raw);
      lineNo = m ? Number(m[1]) : 0;
      continue;
    }
    if (!file) continue;
    if (raw.startsWith("+")) out.get(file).push({ line: lineNo++, text: raw.slice(1) });
  }
  return out;
}

const inActions = !!process.env.GITHUB_ACTIONS;

/** Prints a finding; in Actions also as an annotation on the file and line. */
export function report(level, msg, file, line) {
  if (inActions) {
    const loc = file ? ` file=${file}${line ? `,line=${line}` : ""}` : "";
    console.log(`::${level === "error" ? "error" : "warning"}${loc}::${msg.replace(/\n/g, "%0A")}`);
  } else {
    const where = file ? `${file}${line ? `:${line}` : ""}  ` : "";
    console.log(`${level === "error" ? "✗" : "!"} ${where}${msg}`);
  }
}

/** Appends Markdown to the job summary in Actions (no-op locally). */
export async function summary(md) {
  const p = process.env.GITHUB_STEP_SUMMARY;
  if (!p) return;
  const { appendFileSync } = await import("node:fs");
  appendFileSync(p, md + "\n");
}
