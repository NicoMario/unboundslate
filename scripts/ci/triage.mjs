// Triage automation, run by the "Triage" workflow with the default branch's
// code only (never a pull request's code). It labels; it never closes, merges
// or approves anything.
//
//   node scripts/ci/triage.mjs issue   # issue opened/edited: area, priority, platform from the form
//   node scripts/ci/triage.mjs pr      # pull request: size, first-time welcome, AI label, gatekeeper note
//
// Needs GITHUB_TOKEN, GITHUB_REPOSITORY and GITHUB_EVENT_PATH (set in Actions).
// Concept: docs/contribution-pipeline.md § Triage.
import { event } from "./lib.mjs";
import { GENERATED, sizeLabel } from "./rules.mjs";

const ev = event();
const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
if (!ev || !repo || !token) {
  console.error("triage: needs GITHUB_EVENT_PATH, GITHUB_REPOSITORY and GITHUB_TOKEN (runs in GitHub Actions)");
  process.exit(2);
}

async function api(method, path, body) {
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok && res.status !== 404) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 || res.status === 404 ? null : res.json();
}
async function paginate(path) {
  const out = [];
  for (let page = 1; ; page++) {
    const batch = await api("GET", `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    if (!batch?.length) return out;
    out.push(...batch);
    if (batch.length < 100) return out;
  }
}
const addLabels = (n, labels) => labels.length && api("POST", `/issues/${n}/labels`, { labels });
const removeLabel = (n, label) => api("DELETE", `/issues/${n}/labels/${encodeURIComponent(label)}`);
async function commentOnce(n, marker, body) {
  const comments = await paginate(`/issues/${n}/comments`);
  if (comments.some((c) => c.body?.includes(marker))) return;
  await api("POST", `/issues/${n}/comments`, { body: `${marker}\n${body}` });
}

/** The answer under `### heading` in an issue form body. */
export function formAnswer(body, heading) {
  const m = new RegExp(`^###\\s+${heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$([\\s\\S]*?)(?=^###\\s|$(?![\\s\\S]))`, "m").exec(body || "");
  return m ? m[1].trim() : "";
}

const AREAS = [
  [/^Canvas/, "area: canvas"],
  [/^Work/, "area: work"],
  [/^Knowledge/, "area: knowledge"],
  [/^Calendar/, "area: calendar"],
  [/^Agents/, "area: agents"],
  [/^Sync/, "area: sync"],
  [/^Import/, "area: import"],
  [/^Shell/, "area: shell"],
];

async function triageIssue() {
  const issue = ev.issue;
  const have = new Set(issue.labels.map((l) => l.name));
  const want = [];
  const area = formAnswer(issue.body, "Area");
  for (const [re, label] of AREAS) if (re.test(area)) want.push(label);

  const impact = formAnswer(issue.body, "How bad is it?");
  if (/changed or lost/i.test(impact)) want.push("priority: p0", "data-safety");
  else if (/crashes|does not start/i.test(impact)) want.push("priority: p0");

  const platform = formAnswer(issue.body, "Platform");
  const mac = /macOS/.test(platform);
  const win = /Windows/.test(platform);
  if (mac && !win) want.push("platform: macos");
  if (win && !mac) want.push("platform: windows");

  const missing = want.filter((l) => !have.has(l));
  await addLabels(issue.number, missing);
  console.log(`triage: issue #${issue.number} +[${missing.join(", ")}]`);
}

async function triagePr() {
  const pr = ev.pull_request;
  const n = pr.number;
  const have = new Set(pr.labels.map((l) => l.name));
  const files = await paginate(`/pulls/${n}/files`);
  const lines = files.filter((f) => !GENERATED.test(f.filename)).reduce((s, f) => s + f.additions + f.deletions, 0);

  const size = sizeLabel(lines);
  for (const l of have) if (l.startsWith("size: ") && l !== size) await removeLabel(n, l);
  const add = have.has(size) ? [] : [size];

  const ai = /AI assistance:\s*(.+)/i.exec(pr.body || "")?.[1]?.replace(/<!--[\s\S]*?-->/g, "").replace(/[<>]/g, "").trim() ?? "";
  if (ai && !/^(none|no|n\/a|-)\.?$/i.test(ai) && !have.has("ai-assisted")) add.push("ai-assisted");

  const firstTime = ["FIRST_TIME_CONTRIBUTOR", "FIRST_TIMER", "NONE"].includes(pr.author_association);
  if (firstTime && !have.has("first-time contributor")) add.push("first-time contributor");
  await addLabels(n, add);

  if (firstTime && ev.action === "opened")
    await commentOnce(
      n,
      "<!-- triage:welcome -->",
      [
        `Welcome, and thank you for your first pull request to UnboundSlate!`,
        ``,
        `What happens next:`,
        `1. **Checks.** For a first contribution a maintainer approves the CI run first (GitHub's protection against abuse of free runners); then the checks report here. Every failing check says how to fix it; \`npm run gates\` shows the same result on your machine.`,
        `2. **Review.** A maintainer reviews within a few working days. Questions in the review are normal, not a judgement.`,
        `3. **Merge.** When the checks are green and the review approves, the change is squashed into one commit on \`main\`, titled with this pull request's title.`,
        ``,
        `The whole process: [docs/contribution-pipeline.md](https://github.com/${repo}/blob/main/docs/contribution-pipeline.md).`,
      ].join("\n"),
    );

  const trusted = ["OWNER", "MEMBER", "COLLABORATOR"].includes(pr.author_association);
  const GATEKEEPERS = /^(\.github\/|scripts\/ci\/|scripts\/repo\/|src-tauri\/deny\.toml$|\.gitleaks\.toml$|\.gitattributes$)/;
  const touched = files.map((f) => f.filename).filter((f) => GATEKEEPERS.test(f));
  if (!trusted && touched.length)
    await commentOnce(
      n,
      "<!-- triage:gatekeepers -->",
      `**Note for reviewers:** this pull request changes the checks themselves (${touched
        .slice(0, 6)
        .map((f) => `\`${f.replace(/[`\r\n]/g, "?")}\``) // file names come from the PR: no breaking out of the code span
        .join(", ")}${touched.length > 6 ? ", …" : ""}). Its CI results come from its own version of those files, so review them line by line before trusting a green run.`,
    );

  if (size === "size: XL" && ev.action === "opened")
    await commentOnce(
      n,
      "<!-- triage:xl -->",
      `This pull request changes ${lines} lines. Smaller pull requests get reviewed faster and more thoroughly; if it splits naturally (for example refactoring first, behaviour second), please consider it.`,
    );
  console.log(`triage: PR #${n} ${lines} lines, +[${add.join(", ")}]${touched.length ? `, gatekeeper files: ${touched.length}` : ""}`);
}

const mode = process.argv[2];
if (mode === "issue") await triageIssue();
else if (mode === "pr") await triagePr();
else {
  console.error("usage: triage.mjs issue|pr");
  process.exit(2);
}
