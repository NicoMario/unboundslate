import { useEffect, useState } from "react";
import { useTheme } from "../lib/theme";

let library: Promise<typeof import("mermaid").default> | undefined;
function loadMermaid() {
  library ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      htmlLabels: false,
      suppressErrorRendering: true,
      maxTextSize: 50_000,
      maxEdges: 500,
      secure: ["securityLevel", "startOnLoad", "htmlLabels", "maxTextSize", "maxEdges", "suppressErrorRendering"],
    });
    return mermaid;
  }).catch((error) => {
    library = undefined;
    throw error;
  });
  return library;
}

let nextDiagram = 0;
export function MermaidDiagram({ source }: { source: string }) {
  const theme = useTheme();
  const [result, setResult] = useState<{ source: string; uri?: string; error?: string }>();
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(async () => {
      try {
        if (source.length > 50_000) throw Error("Diagram exceeds 50,000 characters.");
        const mermaid = await loadMermaid();
        if (!current) return;
        const id = `slate-diagram-${++nextDiagram}`;
        const { svg } = await mermaid.render(id, source);
        if (current) setResult({ source, uri: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` });
      } catch (e) {
        if (current) setResult({ source, error: e instanceof Error ? e.message : "Diagram could not be rendered." });
      }
    }, 140);
    return () => { current = false; window.clearTimeout(timer); };
  }, [source]);
  if (result?.source !== source) return <span className="font-sans text-xs text-dim">Rendering diagram…</span>;
  if (result.error) return <details className="font-sans text-xs text-amber"><summary>Diagram could not be rendered</summary><pre>{result.error}</pre><pre>{source}</pre></details>;
  return <img alt="Mermaid diagram" src={result.uri} className={`my-2 max-h-[65vh] max-w-full object-contain ${theme === "dark" ? "invert hue-rotate-180" : ""}`} />;
}
