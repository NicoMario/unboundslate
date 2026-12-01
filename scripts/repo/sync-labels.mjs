// Syncs GitHub labels with .github/labels.json (labels as code).
//
//   node scripts/repo/sync-labels.mjs            # dry run: prints the plan
//   node scripts/repo/sync-labels.mjs --apply    # creates, renames, updates
//   node scripts/repo/sync-labels.mjs --apply --prune   # also deletes labels not in the file
//
// Renames keep the label on every issue that has it (GitHub renames in place).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { args, root } from "../ci/lib.mjs";
import { api, paginate, repoSlug } from "./gh.mjs";

const a = args();
const repo = repoSlug();
const spec = JSON.parse(readFileSync(join(root, ".github/labels.json"), "utf8"));
const current = await paginate(`/repos/${repo}/labels`);
const byName = new Map(current.map((l) => [l.name.toLowerCase(), l]));
const plan = [];

for (const [from, to] of Object.entries(spec.renames || {})) {
  if (byName.has(from.toLowerCase()) && !byName.has(to.toLowerCase())) {
    plan.push({ op: "rename", from, to });
    const l = byName.get(from.toLowerCase());
    byName.delete(from.toLowerCase());
    byName.set(to.toLowerCase(), { ...l, name: to });
  }
}
for (const want of spec.labels) {
  const have = byName.get(want.name.toLowerCase());
  if (!have) plan.push({ op: "create", ...want });
  else if (have.color.toLowerCase() !== want.color.toLowerCase() || (have.description || "") !== want.description || have.name !== want.name)
    plan.push({ op: "update", from: have.name, ...want });
}
const wanted = new Set(spec.labels.map((l) => l.name.toLowerCase()));
const extra = [...byName.values()].filter((l) => !wanted.has(l.name.toLowerCase()));
if (a.prune) for (const l of extra) plan.push({ op: "delete", name: l.name });

for (const p of plan) console.log(`${a.apply ? "→" : "would"} ${p.op} ${p.from ? `${p.from} → ` : ""}${p.to || p.name}`);
if (!a.prune && extra.length) console.log(`(kept ${extra.length} label(s) not in the file: ${extra.map((l) => l.name).join(", ")}; --prune deletes them)`);
if (!plan.length) console.log("labels: in sync");
if (!a.apply) {
  if (plan.length) console.log("\nDry run. Re-run with --apply to change GitHub.");
  process.exit(0);
}

let failed = 0;
for (const p of plan) {
  const res =
    p.op === "rename"
      ? await api("PATCH", `/repos/${repo}/labels/${encodeURIComponent(p.from)}`, { new_name: p.to })
      : p.op === "create"
        ? await api("POST", `/repos/${repo}/labels`, { name: p.name, color: p.color, description: p.description })
        : p.op === "update"
          ? await api("PATCH", `/repos/${repo}/labels/${encodeURIComponent(p.from)}`, { new_name: p.name, color: p.color, description: p.description })
          : await api("DELETE", `/repos/${repo}/labels/${encodeURIComponent(p.name)}`);
  if (!res.ok) {
    failed++;
    console.error(`✗ ${p.op} ${p.name || p.to}: ${res.status} ${JSON.stringify(res.data)}`);
  }
}
process.exit(failed ? 1 : 0);
