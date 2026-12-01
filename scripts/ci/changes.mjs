// Decides which expensive CI jobs a pull request needs, conservatively: a job
// is skipped only when no file it could depend on changed. Pushes to main,
// merge queue runs and manual runs always run everything.
//
//   node scripts/ci/changes.mjs            # prints code=… and rust=… (GITHUB_OUTPUT format)
//
// Concept: docs/contribution-pipeline.md § Stages.
import { changedFiles, event, range } from "./lib.mjs";

// Files that cannot affect a build or a test.
const DOCS_ONLY = [
  /^docs\//,
  /^[^/]+\.md$/, // top-level README, AGENTS, VISION, …
  /^\.github\/ISSUE_TEMPLATE\//,
  /^\.github\/[^/]+\.md$/,
  /^brand\//,
  /^LICENSE$/,
  /^NOTICE$/,
];
// Files the Rust build and tests never read. src/extensions/ is embedded into
// the binary (include_str!), so it is not in this list.
const UI_ONLY = [/^src\/(?!extensions\/)/, /^(index|preview|presenter|capture)\.html$/, /^public\//];

const ev = event();
const all = !ev?.pull_request; // push, merge_group, workflow_dispatch, local
let code = true;
let rust = true;
let files = [];
if (!all) {
  files = changedFiles(range()).map((f) => f.path);
  const docsOnly = (p) => DOCS_ONLY.some((re) => re.test(p));
  const uiOnly = (p) => docsOnly(p) || UI_ONLY.some((re) => re.test(p));
  code = files.length === 0 || !files.every(docsOnly);
  rust = code && !files.every(uiOnly);
}
console.log(`code=${code}`);
console.log(`rust=${rust}`);
console.error(
  all
    ? "changes: not a pull request, running every job"
    : `changes: ${files.length} file(s); code jobs ${code ? "run" : "skipped (docs only)"}, Rust jobs ${rust ? "run" : "skipped (no file the Rust build reads)"}`,
);
