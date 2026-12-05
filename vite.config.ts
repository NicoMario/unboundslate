import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createReadStream, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";

/**
 * pdf.js resources (CMaps for CJK text, standard fonts for PDFs that do not
 * embed theirs, WASM image decoders) served at /pdfjs/ in dev and copied into
 * the bundle on build. Everything stays local; nothing is fetched from a CDN.
 */
function pdfjsResources(): Plugin {
  const root = resolve(import.meta.dirname, "node_modules/pdfjs-dist");
  const dirs = ["cmaps", "standard_fonts", "wasm"];
  return {
    name: "pdfjs-resources",
    configureServer(server) {
      server.middlewares.use("/pdfjs", (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? "").split("?")[0]).replace(/^\/+/, "");
        const file = join(root, rel);
        if (!dirs.includes(rel.split("/")[0]) || !file.startsWith(root) || !statSync(file, { throwIfNoEntry: false })?.isFile()) return next();
        if (file.endsWith(".wasm")) res.setHeader("Content-Type", "application/wasm");
        createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const dir of dirs)
        for (const name of readdirSync(join(root, dir)))
          this.emitFile({ type: "asset", fileName: `pdfjs/${dir}/${name}`, source: readFileSync(join(root, dir, name)) });
    },
  };
}

const host = process.env.TAURI_DEV_HOST;

// https://v2.tauri.app/start/frontend/vite/
export default defineConfig({
  plugins: [react(), tailwindcss(), pdfjsResources()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target: "safari15",
    minify: !process.env.TAURI_ENV_DEBUG,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    // pdf.js and the editor are loaded lazily; their chunks are big by design.
    chunkSizeWarningLimit: 2000,
    // Pages: the app, the ⌥Space quick-capture window and the presenter view (--- facilitation ---).
    rolldownOptions: { input: { main: resolve(import.meta.dirname, "index.html"), capture: resolve(import.meta.dirname, "capture.html"), presenter: resolve(import.meta.dirname, "presenter.html") } },
  },
});
