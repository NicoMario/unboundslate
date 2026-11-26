import React from "react";
import ReactDOM from "react-dom/client";
import { initTheme, revealWindow } from "./lib/theme";
import App from "./App";
import "./styles.css";

initTheme();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
revealWindow();
