// Runs every gate the CI runs, on your machine, in the same order, and prints
// one table. Green here means green in CI (except platform differences: CI
// also runs on the other operating system).
//
//   npm run gates            # everything (Rust takes minutes)
//   npm run gates -- --fast  # skip the Rust gates (UI-only change)
//   npm run gates -- --bail  # stop at the first failure
//
// Optional tools are used when installed and reported as skipped otherwise:
// actionlint, gitleaks, cargo-deny. Concept: docs/contribution-pipeline.md
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { args, root } from "./lib.mjs";

const a = args();
const rust = join(root, "src-tauri");
const has = (bin) => spawnSync(process.platform === "win32" ? "where" : "which", [bin], { stdio: "ignore" }).status === 0;
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

const gates = [
  { name: "Guard (project rules on your diff)", cmd: ["node", "scripts/ci/guard.mjs"] },
  { name: "Sign-off (DCO) on your commits", cmd: ["node", "scripts/ci/pr-policy.mjs", "--base", "origin/main"], soft: true },
  { name: "Markdown links", cmd: ["node", "scripts/check-links.mjs"] },
  { name: "Workflow lint (actionlint)", cmd: ["actionlint"], tool: "actionlint" },
  { name: "Secret scan (gitleaks, your commits)", cmd: ["gitleaks", "git", "--no-banner", "--redact", "--log-opts=origin/main..HEAD", "."], tool: "gitleaks" },
  { name: "Types (tsc)", cmd: [npx, "tsc", "--noEmit", "-p", "."] },
  { name: "Frontend tests (vitest)", cmd: [npm, "test", "--silent"] },
  { name: "Frontend build", cmd: [npm, "run", "build", "--silent"] },
  { name: "Rust licences and sources (cargo-deny)", cmd: ["cargo", "deny", "check", "bans", "licenses", "sources"], cwd: rust, rust: true, tool: "cargo-deny" },
  { name: "Clippy (0 warnings)", cmd: ["cargo", "clippy", "--locked", "--all-targets", "--", "-D", "warnings"], cwd: rust, rust: true },
  { name: "Rust tests", cmd: ["cargo", "test", "--locked"], cwd: rust, rust: true },
];

const results = [];
for (const g of gates) {
  if (g.rust && a.fast) {
    results.push({ ...g, status: "skipped (--fast)" });
    continue;
  }
  if (g.tool && !has(g.tool)) {
    results.push({ ...g, status: `skipped (${g.tool} not installed; CI runs it)` });
    continue;
  }
  console.log(`\n━━ ${g.name}\n$ ${g.cmd.join(" ")}`);
  const t0 = Date.now();
  const res = spawnSync(g.cmd[0], g.cmd.slice(1), { cwd: g.cwd || root, stdio: "inherit", shell: process.platform === "win32" });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  const ok = res.status === 0;
  results.push({ ...g, status: ok ? "ok" : g.soft ? "warning" : "FAILED", secs });
  if (!ok && !g.soft && a.bail) break;
}

const icon = (s) => (s === "ok" ? "✓" : s === "FAILED" ? "✗" : s === "warning" ? "!" : "·");
console.log("\n━━ Summary");
for (const r of results) console.log(`${icon(r.status)} ${r.name.padEnd(42)} ${r.status}${r.secs ? `  ${r.secs}s` : ""}`);
const failed = results.filter((r) => r.status === "FAILED");
console.log(failed.length ? `\n${failed.length} gate(s) failed. Fix them before you push.` : "\nAll gates green. Push and open the pull request.");
process.exit(failed.length ? 1 : 0);
