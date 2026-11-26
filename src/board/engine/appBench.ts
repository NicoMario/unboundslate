// --- engine --- the board benchmark in the real app window (WKWebView).
// A debug build started with `UNBOUNDSLATE_BENCH=<results.json>` (see
// src-tauri/src/app_bench.rs) opens the Canvas screen, runs every scenario
// of bench.ts once the board is on screen and writes the results there.
import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "../../lib/api";
import { useSlate } from "../../lib/store";
import { runAll, type BenchHost } from "./bench";

let requested: string | null = null;
let ran = false;

/** Whether this session runs the benchmark (dev server, or a requested app run). */
export const benchEnabled = () => import.meta.env.DEV || !!requested;

/** App start: ask the shell whether a benchmark run was requested (release builds always say no). */
export async function startAppBench(): Promise<void> {
  if (!inTauri) return;
  requested = await invoke<string | null>("bench_config").catch(() => null);
  // In memory only: the stored last screen stays as it was.
  if (requested) useSlate.setState({ screen: "canvas" });
}

/** Called when a board editor registers its benchmark host. */
export function runAppBenchIfRequested(host: BenchHost): void {
  if (!requested || ran) return;
  ran = true;
  setTimeout(async () => {
    await document.fonts.ready;
    let text: string;
    try {
      text = JSON.stringify(await runAll(host), null, 2);
    } catch (e) {
      text = JSON.stringify({ error: String(e) });
    }
    await invoke("bench_write", { text }).catch(() => {});
  }, 2500);
}
