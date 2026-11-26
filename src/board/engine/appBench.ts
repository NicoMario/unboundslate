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
  if (!requested) return;
  // In memory only: the stored last screen stays as it was.
  useSlate.setState({ screen: "canvas" });
  // Diagnostics when the run never starts (no board, a script error).
  const errors: string[] = [];
  window.addEventListener("error", (e) => errors.push(String(e.message)));
  window.addEventListener("unhandledrejection", (e) => errors.push(String((e as PromiseRejectionEvent).reason)));
  setTimeout(() => {
    if (ran) return;
    const st = useSlate.getState() as unknown as Record<string, unknown>;
    const text = JSON.stringify({ error: "the benchmark did not start within 120 s", errors, screen: st.screen, onboarding: !!st.onboarding });
    void invoke("bench_write", { text }).catch(() => {});
  }, 120_000);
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
