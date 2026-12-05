import type { NodeViewRenderer } from "@tiptap/core";
import { ReactNodeViewRenderer, NodeViewWrapper, NodeViewContent, type NodeViewProps } from "@tiptap/react";
import { MermaidDiagram } from "./MermaidDiagram";

export function DiagramCodeBlock({ node }: NodeViewProps) {
  const language = String(node.attrs.language ?? "");
  const code = <pre spellCheck={false}><NodeViewContent<"code"> as="code" className={language ? `language-${language}` : undefined} /></pre>;
  return (
    <NodeViewWrapper>
      {language === "mermaid" ? <>
        <div contentEditable={false}><MermaidDiagram source={node.textContent} /></div>
        <details><summary contentEditable={false} className="cursor-pointer font-sans text-xs text-steel">Diagram source</summary>{code}</details>
      </> : code}
    </NodeViewWrapper>
  );
}

// Ordinary highlighted code stays in the lightweight DOM view. Only a
// Mermaid fence needs React and the diagram renderer.
const renderDiagram = ReactNodeViewRenderer(DiagramCodeBlock);
export const renderCodeBlock: NodeViewRenderer = props => {
  if (props.node.attrs.language === "mermaid") return renderDiagram(props);
  const dom = document.createElement("pre");
  const contentDOM = document.createElement("code");
  const setLanguage = (language: unknown) => { contentDOM.className = language ? `language-${language}` : ""; };
  setLanguage(props.node.attrs.language);
  dom.append(contentDOM);
  return { dom, contentDOM, update(node) {
    if (node.type !== props.node.type || node.attrs.language === "mermaid") return false;
    setLanguage(node.attrs.language);
    return true;
  }};
};
