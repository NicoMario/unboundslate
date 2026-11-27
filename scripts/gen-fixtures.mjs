// Regenerate the browser-preview fixtures (src/dev/fixtures.json and the
// sample PDF) from a fresh copy of the demo vault:
//   node scripts/gen-fixtures.mjs
// Starts the headless MCP/REST server on a temporary folder, reads every
// node through /api, then stops it. Times in the fixtures are the demo's.
import { spawn, execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// --- windows --- fileURLToPath: `C:\...`, not `/C:/...`
const root = fileURLToPath(new URL("..", import.meta.url));
const port = 4399;
// Optional: --vault <path> uses an existing vault (no demo files are written)
// and --out <file> writes the fixtures elsewhere; for previews with real data:
//   node scripts/gen-fixtures.mjs --vault ~/copy-of-vault --out /tmp/real.json
// then open preview.html?fixtures=<url of that file>.
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : null;
};
const given = arg("--vault");
const out = arg("--out");
const vault = given ?? mkdtempSync(join(tmpdir(), "us-fixtures-"));
const base = `http://127.0.0.1:${port}`;

execFileSync("cargo", ["build", "--quiet", "--manifest-path", join(root, "src-tauri/Cargo.toml"), "--bin", "unboundslate-mcp"], { stdio: "inherit" });
// --- conventions/ux --- honour CARGO_TARGET_DIR (shared build folders)
const bin = join(process.env.CARGO_TARGET_DIR ?? join(root, "src-tauri/target"), "debug/unboundslate-mcp" + (process.platform === "win32" ? ".exe" : "")); // --- windows ---
// The proposal the app shows on first open, and the confirmed conventions if any.
let conventionsProposal = null;
try {
  conventionsProposal = JSON.parse(execFileSync(bin, ["conventions", "--vault", vault, "--json"], { stdio: ["ignore", "pipe", "ignore"] }).toString());
} catch {
  /* demo vault before it is written: no proposal */
}
const server = spawn(bin, ["--vault", vault, ...(given ? [] : ["--demo"]), "--http", "--port", String(port), "--no-auth", "--no-watch"], {
  stdio: ["ignore", "ignore", "inherit"],
});

const get = async (path) => {
  const r = await fetch(base + path);
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json();
};

try {
  for (let i = 0; ; i++) {
    try {
      await get("/api/health");
      break;
    } catch (e) {
      if (i > 100) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const overview = await get("/api/overview");
  const nodes = (await get("/api/nodes?limit=5000")).nodes;
  const docs = {};
  for (const n of nodes) {
    const context = await get(`/api/nodes/${encodeURIComponent(n.id)}`);
    docs[n.id] = { context, raw: n.kind === "markdown" ? readFileSync(join(vault, n.path), "utf8") : null };
  }
  const priorities = await get("/api/priorities?limit=50");
  const plan = await (
    await fetch(`${base}/api/tools/get_work_plan`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ include_done: true }) })
  ).json();
  const annotations = {};
  for (const n of nodes.filter((n) => n.kind === "asset")) {
    try {
      annotations[n.path] = JSON.parse(readFileSync(join(vault, `${n.path}.annotations.json`), "utf8"));
    } catch {
      /* no layer */
    }
  }
  const canvases = {};
  for (const n of nodes.filter((n) => n.kind === "canvas")) canvases[n.id] = JSON.parse(readFileSync(join(vault, n.path), "utf8"));
  const tool = async (name, body) => (await fetch(`${base}/api/tools/${name}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
  const databases = {};
  for (const n of nodes.filter((n) => n.node_type === "database")) {
    const first = await tool("query_database", { database: n.id });
    databases[n.id] = { [""]: first };
    for (const v of first.def.views) databases[n.id][v.name] = await tool("query_database", { database: n.id, view: v.name });
  }
  let conventions = null;
  try {
    conventions = JSON.parse(readFileSync(join(vault, ".unboundslate/conventions.json"), "utf8"));
  } catch {
    /* none confirmed */
  }
  const fixtures = { conventions, conventionsProposal, nodes, priorities: priorities.clients ?? priorities, clients: overview.clients, stats: overview.stats, docs, annotations, work: plan.items, canvases, databases };
  writeFileSync(out ?? join(root, "src/dev/fixtures.json"), JSON.stringify(fixtures));
  if (!given) copyFileSync(join(vault, "assets/acme-rfp.pdf"), join(root, "src/dev/acme-rfp.pdf"));
  console.log(`fixtures: ${nodes.length} nodes, ${Object.keys(annotations).length} annotation layers`);
} finally {
  server.kill();
  if (!given) rmSync(vault, { recursive: true, force: true });
}
