import "./lib/webBridge"; // --- web --- must run first: installs the browser IPC bridge
import React from "react";
import ReactDOM from "react-dom/client";
import { initTheme, revealWindow } from "./lib/theme";
import { markDocument } from "./lib/platform"; // --- windows ---
import App from "./App";
import "./styles.css";

initTheme();
markDocument();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
revealWindow();
