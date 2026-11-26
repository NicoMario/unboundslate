// Synthetic vault with one large board for the rendering benchmark in the
// real app window (docs/performance.md § Board rendering).
//   node scripts/bench/gen_board.ts <vault-dir> <items> [<config-dir>]
// Writes <vault-dir>/boards/load-<items>.canvas.json (the same seeded mix as
// preview.html?bigboard=<items>&mix=1) and, when a config dir is given, a
// config.json there that opens this vault (for UNBOUNDSLATE_CONFIG_DIR).
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { syntheticBoard } from "../../src/board/engine/synth.ts";

const [vaultArg, itemsArg, configArg] = process.argv.slice(2);
if (!vaultArg || !itemsArg) {
  console.error("usage: node scripts/bench/gen_board.ts <vault-dir> <items> [<config-dir>]");
  process.exit(2);
}
const vault = resolve(vaultArg);
const n = Number(itemsArg);
mkdirSync(join(vault, "boards"), { recursive: true });
writeFileSync(join(vault, "boards", `load-${n}.canvas.json`), JSON.stringify(syntheticBoard(n, true), null, 1));
writeFileSync(join(vault, "README.md"), `# Benchmark vault\n\nSynthetic board with ${n} items for the rendering benchmark.\n`);
if (configArg) {
  const dir = resolve(configArg);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "config.json"), JSON.stringify({ vault_path: vault, recent_vaults: [vault], mcp_enabled: false, mcp_port: 47811, api_token: "bench-local-only" }, null, 2));
}
console.log(`board with ${n} items in ${vault}`);
