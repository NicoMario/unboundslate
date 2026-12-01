// Applies the repository settings in .github/settings/ to GitHub: merge rules,
// security features, Actions policy and the rulesets that protect main and the
// release tags. Dry run by default; it reads the live state and prints what
// would change.
//
//   node scripts/repo/apply-settings.mjs           # dry run (read-only)
//   node scripts/repo/apply-settings.mjs --apply   # change GitHub (needs admin)
//
// Idempotent: run it again after any change to .github/settings/.
// Concept: docs/contribution-pipeline.md § Repository settings.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { args, root } from "../ci/lib.mjs";
import { api, repoSlug } from "./gh.mjs";

const a = args();
const apply = !!a.apply;
const repo = repoSlug();
const dir = join(root, ".github/settings");
const cfg = JSON.parse(readFileSync(join(dir, "repository.json"), "utf8"));
let failures = 0;

const show = (v) => JSON.stringify(v);
// GitHub returns defaults the files leave out (e.g. `required_reviewers: []` in a
// ruleset), so a setting is as configured when every value in the file matches.
// Lists must match in full.
function same(want, have) {
  if (Array.isArray(want)) return Array.isArray(have) && want.length === have.length && want.every((v, i) => same(v, have[i]));
  if (want && typeof want === "object") return Object.entries(want).every(([k, v]) => same(v, have?.[k]));
  return want === have;
}
async function step(label, current, desired, send) {
  if (current !== undefined && same(desired, current)) {
    console.log(`✓ ${label}: as configured`);
    return;
  }
  const diff =
    current && typeof desired === "object" && !Array.isArray(desired)
      ? Object.entries(desired)
          .filter(([k, v]) => !same(v, current[k]))
          .map(([k, v]) => `${k}: ${show(current[k])} → ${show(v)}`)
          .join(", ")
      : show(desired);
  if (!apply) {
    console.log(`• ${label}: would set ${diff}`);
    return;
  }
  const res = await send();
  if (res.ok) console.log(`→ ${label}: set ${diff}`);
  else {
    failures++;
    console.log(`✗ ${label}: ${res.status} ${res.data?.message || ""}${res.data?.errors ? ` ${show(res.data.errors)}` : ""}`);
  }
}

const { ok, data: info, status } = await api("GET", `/repos/${repo}`);
if (!ok) throw new Error(`cannot read ${repo}: ${status}`);
const isOrg = info.owner.type === "Organization";
console.log(`${repo} (${info.visibility}, owned by ${isOrg ? "an organization" : "a user"})${apply ? "" : " — dry run"}\n`);
if (apply && !info.permissions?.admin) throw new Error("--apply needs admin rights on the repository");

// Merge and repository options
const { security_and_analysis: sa, ...repoFields } = cfg.repository;
await step("merge and repository options", info, repoFields, () => api("PATCH", `/repos/${repo}`, repoFields));
await step("secret scanning and push protection", info.security_and_analysis, sa, () =>
  api("PATCH", `/repos/${repo}`, { security_and_analysis: sa }),
);

// Security features with their own endpoints
const vuln = await api("GET", `/repos/${repo}/vulnerability-alerts`);
await step("Dependabot alerts", vuln.status === 204, cfg.security.vulnerability_alerts, () =>
  api(cfg.security.vulnerability_alerts ? "PUT" : "DELETE", `/repos/${repo}/vulnerability-alerts`),
);
const fixes = await api("GET", `/repos/${repo}/automated-security-fixes`);
await step("Dependabot security updates", fixes.data?.enabled ?? false, cfg.security.automated_security_fixes, () =>
  api(cfg.security.automated_security_fixes ? "PUT" : "DELETE", `/repos/${repo}/automated-security-fixes`),
);
const pvr = await api("GET", `/repos/${repo}/private-vulnerability-reporting`);
await step("private vulnerability reporting", pvr.data?.enabled ?? false, cfg.security.private_vulnerability_reporting, () =>
  api(cfg.security.private_vulnerability_reporting ? "PUT" : "DELETE", `/repos/${repo}/private-vulnerability-reporting`),
);

// Actions policy
const act = cfg.actions;
const perm = await api("GET", `/repos/${repo}/actions/permissions`);
await step("Actions: allowed actions and SHA pinning", perm.data, act.permissions, () => api("PUT", `/repos/${repo}/actions/permissions`, act.permissions));
const sel = await api("GET", `/repos/${repo}/actions/permissions/selected-actions`);
const selWant = { ...act.selected_actions, patterns_allowed: [...act.selected_actions.patterns_allowed].sort() };
const selHave = sel.ok ? { ...sel.data, patterns_allowed: [...(sel.data.patterns_allowed || [])].sort().join("\n") } : undefined;
await step("Actions: allow-list", selHave, { ...selWant, patterns_allowed: selWant.patterns_allowed.join("\n") }, () =>
  api("PUT", `/repos/${repo}/actions/permissions/selected-actions`, act.selected_actions),
);
const wf = await api("GET", `/repos/${repo}/actions/permissions/workflow`);
await step("Actions: token read-only, cannot approve PRs", wf.data, act.workflow, () => api("PUT", `/repos/${repo}/actions/permissions/workflow`, act.workflow));
const fork = await api("GET", `/repos/${repo}/actions/permissions/fork-pr-contributor-approval`);
await step("Actions: approve first-time contributors' runs", fork.ok ? fork.data : undefined, act.fork_pr_contributor_approval, () =>
  api("PUT", `/repos/${repo}/actions/permissions/fork-pr-contributor-approval`, act.fork_pr_contributor_approval),
);

// Rulesets
const existing = (await api("GET", `/repos/${repo}/rulesets?per_page=100`)).data || [];
for (const file of cfg.rulesets) {
  const spec = JSON.parse(readFileSync(join(dir, file), "utf8"));
  const mq = spec.$merge_queue_when_owned_by_an_organization;
  delete spec.$merge_queue_when_owned_by_an_organization;
  if (mq && isOrg) {
    spec.rules.push(mq);
    // With a merge queue every change is re-tested on top of main anyway.
    for (const r of spec.rules) if (r.type === "required_status_checks") r.parameters.strict_required_status_checks_policy = false;
  }
  const found = existing.find((r) => r.name === spec.name);
  let current;
  if (found) current = (await api("GET", `/repos/${repo}/rulesets/${found.id}`)).data;
  const norm = (r) =>
    r && {
      enforcement: r.enforcement,
      conditions: r.conditions,
      bypass: (r.bypass_actors || []).map((b) => [b.actor_id, b.actor_type, b.bypass_mode]),
      rules: Object.fromEntries((r.rules || []).map((x) => [x.type, x.parameters || {}])),
    };
  const want = norm(spec);
  const have = norm(current);
  const fields = have
    ? Object.keys(want).filter((k) =>
        k === "rules" ? Object.keys(want.rules).sort().join() !== Object.keys(have.rules).sort().join() || !same(want.rules, have.rules) : !same(want[k], have[k]),
      )
    : null;
  const label = `ruleset "${spec.name}"`;
  if (have && fields.length === 0) {
    console.log(`✓ ${label}: as configured`);
    continue;
  }
  const what = have ? `update ${fields.join(", ")}` : `create with ${spec.rules.map((r) => r.type).join(", ")}`;
  if (!apply) {
    console.log(`• ${label}: would ${what}`);
    continue;
  }
  const res = found ? await api("PUT", `/repos/${repo}/rulesets/${found.id}`, spec) : await api("POST", `/repos/${repo}/rulesets`, spec);
  if (res.ok) console.log(`→ ${label}: ${what}`);
  else {
    failures++;
    console.log(`✗ ${label}: ${res.status} ${res.data?.message || ""}${res.data?.errors ? ` ${show(res.data.errors)}` : ""}`);
  }
}
if (!isOrg) console.log("\nNote: the merge queue needs an organization-owned repository; until then main requires branches to be up to date instead.");

if (!apply) console.log("\nDry run: nothing changed. Re-run with --apply (repository admin) to change GitHub.");
process.exit(failures ? 1 : 0);
