// Renders a Mermaid flowchart in the v3 look (square shapes, hairlines,
// Geist). Mermaid is loaded lazily so it stays out of the startup bundle.
import { useEffect, useId, useState } from "react";

let ready: Promise<typeof import("mermaid").default> | null = null;

function loadMermaid() {
  ready ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif",
      flowchart: { useMaxWidth: false, htmlLabels: false, curve: "linear", padding: 14, nodeSpacing: 48, rankSpacing: 64 },
      themeVariables: {
        darkMode: true,
        background: "#050607",
        fontSize: "14px",
        primaryColor: "#050607",
        primaryTextColor: "#F2F3F5",
        primaryBorderColor: "#3A414C",
        secondaryColor: "#0C0E11",
        tertiaryColor: "#0C0E11",
        lineColor: "#8A919C",
        textColor: "#C9CDD4",
        clusterBkg: "#050607",
        clusterBorder: "#23272E",
        edgeLabelBackground: "#050607",
        titleColor: "#8A919C",
      },
      themeCSS: `
        .node rect, .node polygon, .node circle, .node path { stroke-width: 1px; }
        .node rect { rx: 0; ry: 0; }
        .cluster rect { rx: 0; ry: 0; stroke-width: 1px; }
        .cluster-label text, .cluster-label span { fill: #8A919C; }
        .edgeLabel, .edgeLabel text { fill: #C9CDD4; font-size: 12px; }
        .flowchart-link { stroke-width: 1px; }
      `,
    });
    return mermaid;
  });
  return ready;
}

export function Mermaid({ code }: { code: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    loadMermaid()
      .then((m) => m.render(`m${id}${Date.now()}`, code))
      .then((r) => live && setSvg(r.svg))
      .catch((e) => live && setError(String(e?.message ?? e)));
    return () => {
      live = false;
    };
  }, [code, id]);

  if (error) return <p className="text-amber">The diagram could not be rendered: {error}</p>;
  if (!svg) return <p className="text-steel">Rendering…</p>;
  return (
    <div
      className="mermaid-view flex min-w-max justify-center [&_svg]:h-auto [&_svg]:max-w-none"
      // Mermaid output with securityLevel "strict" (labels are escaped, no scripts).
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
