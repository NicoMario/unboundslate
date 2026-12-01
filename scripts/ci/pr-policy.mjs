// Pull request policy: the title (it becomes the squash commit on main), the
// Developer Certificate of Origin sign-off on every commit, and an issue link
// for large changes. Runs in CI (workflow "PR policy") and locally:
//
//   node scripts/ci/pr-policy.mjs --title "Canvas: snap sticky notes to the grid"
//   node scripts/ci/pr-policy.mjs --base origin/main          # sign-offs on your branch
//
// Concept: docs/contribution-pipeline.md § Pull requests.
import { args, event, git, range, report, summary } from "./lib.mjs";
import { GENERATED, titleProblems } from "./rules.mjs";

const a = args();
const ev = event();
const pr = ev?.pull_request;

if (ev?.merge_group) {
  console.log("pr-policy: merge queue run; every rule was already checked on the pull request.");
  process.exit(0);
}

const problems = [];
const fail = (rule, msg, fix) => problems.push({ rule, msg, fix });

// --- Title -----------------------------------------------------------------

const title = a.title ?? pr?.title;
if (title !== undefined) for (const msg of titleProblems(String(title))) fail("title", msg, "Edit the pull request title; the check re-runs by itself.");

// --- Developer Certificate of Origin ----------------------------------------

const BOT = /\[bot\]|^(dependabot|github-actions|renovate)\b/i;
function signoffProblems(r) {
  const out = [];
  const log = git(["log", "--no-merges", "--format=%H%x00%an%x00%ae%x00%B%x01", `${r.base}..${r.head}`]);
  const commits = log.split("\x01").map((c) => c.trim()).filter(Boolean);
  for (const c of commits) {
    const [sha, name, email, body] = c.split("\x00");
    if (BOT.test(name) || BOT.test(email)) continue;
    const signed = [...body.matchAll(/^Signed-off-by:\s*(.+?)\s*<([^>]+)>\s*$/gim)];
    if (!signed.some((m) => m[2].toLowerCase() === email.toLowerCase()))
      out.push({ sha: sha.slice(0, 9), name, email, has: signed.map((m) => m[2]) });
  }
  return { checked: commits.length, missing: out };
}

const shouldCheckSignoff = !a["no-signoff"] && (pr || a.base || !title);
let dco = { checked: 0, missing: [] };
if (shouldCheckSignoff) {
  dco = signoffProblems(range(a));
  if (dco.missing.length)
    fail(
      "sign-off",
      `${dco.missing.length} of ${dco.checked} commit(s) lack the Developer Certificate of Origin sign-off:\n` +
        dco.missing
          .map((m) => `    ${m.sha} by ${m.name}: needs \`Signed-off-by: ${m.name} <${m.email}>\`${m.has.length ? ` (found ${m.has.join(", ")})` : ""}`)
          .join("\n"),
      "Sign off every commit of the branch and push again:\n" +
        "    git rebase --signoff origin/main\n    git push --force-with-lease\n" +
        "From now on commit with `git commit -s`. GitHub's web editor signs off for you.",
    );
}

// --- Large changes need an agreed issue -------------------------------------

const LARGE = 500;
if (pr) {
  const r = range(a);
  let changedLines = 0;
  for (const row of git(["diff", "--numstat", `${r.base}...${r.head}`]).split("\n").filter(Boolean)) {
    const [add, del, file] = row.split("\t");
    if (add === "-" || GENERATED.test(file)) continue;
    changedLines += Number(add) + Number(del);
  }
  const labels = (pr.labels || []).map((l) => l.name);
  const linksIssue = /(^|[\s(])#\d+\b|github\.com\/[^/\s]+\/[^/\s]+\/issues\/\d+/.test(pr.body || "");
  if (changedLines > LARGE && !linksIssue && !labels.includes("policy: no-issue-needed"))
    fail(
      "issue-link",
      `This pull request changes ${changedLines} lines (more than ${LARGE}, lock files and generated fixtures not counted) but links no issue.`,
      "Large changes start with an issue where the approach is agreed. Add `Closes #<number>` to the description. " +
        "A maintainer can waive this with the label `policy: no-issue-needed`.",
    );
}

// --- Report -----------------------------------------------------------------

for (const p of problems) report("error", `[${p.rule}] ${p.msg}\n${p.fix}`);
const parts = [title !== undefined ? "title" : null, shouldCheckSignoff ? `${dco.checked} commit sign-off(s)` : null, pr ? "issue link" : null].filter(Boolean);
if (problems.length === 0) console.log(`pr-policy: ok (${parts.join(", ")})`);
await summary(
  problems.length === 0
    ? `### PR policy ✅\nChecked: ${parts.join(", ")}.`
    : `### PR policy ❌\n${problems.map((p) => `- **${p.rule}**: ${p.msg}\n\n  ${p.fix.replace(/\n/g, "\n  ")}`).join("\n")}`,
);
process.exit(problems.length ? 1 : 0);
